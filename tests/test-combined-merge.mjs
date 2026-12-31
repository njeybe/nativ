import { testHome } from './helpers/test-home.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { mergeChecked, withMergeLock } from '../dist/runner/checked-merge.js';
import { WorktreeMergeError } from '../dist/core/worktree-merge.js';
import { loadMerges } from '../dist/modules/gate/index.js';
import { worktreeMerge } from '../dist/runner/worktree-merge-action.js';
import {
  EXIT_OK, assertClean, branchOf, commitAll, complete, createWorktree, failsWhen, finishTask, git, headOf, logScript,
  makeProject, makeTask, merge, setPlan, start, taskOf, withFullDisk, write, writeConfig,
} from './helpers/merge-fixture.mjs';

// On Windows git may check a file out with CRLF line endings; compare it with LF only.
const readText = (file) => fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n');

console.log('--- Combined check when a worktree merges ---');

{
  const root = makeProject('issue');
  write(root, 'price.js', 'export const price = (n) => n * 2;\n');
  write(root, 'cart.js', "import { price } from './price.js';\n"
    + 'export const cart = (n) => price(n) + 1;\n');
  commitAll(root, 'base');
  setPlan(root, [
    makeTask('task-1', 'node check-1.mjs', { status: 'pending', title: 'Rename price to getPrice' }),
    makeTask('task-2', 'node check-2.mjs', { status: 'pending', title: 'Add the total' }),
  ]);
  const dir2 = await finishTask(root, 'task-2', {
    'total.js': "import { price } from './price.js';\n"
      + 'export const total = (xs) => xs.reduce((a, x) => a + price(x), 0);\n',
    'check-2.mjs': "import { total } from './total.js';\nif (total([1, 2]) !== 6) process.exit(1);\n",
  });
  await finishTask(root, 'task-1', {
    'price.js': 'export const getPrice = (n) => n * 2;\n',
    'cart.js': "import { getPrice } from './price.js';\nexport const cart = (n) => getPrice(n) + 1;\n",
    'check-1.mjs': "import { getPrice } from './price.js';\nif (getPrice(2) !== 4) process.exit(1);\n",
  });
  const first = await merge(root, 'task-1');
  assert.equal(first.failed, false, JSON.stringify(first.body));
  assert.equal(first.body.combined, undefined, 'nothing merged since the start, so no combined check');
  const head = headOf(root);
  const progress = [];
  const second = await worktreeMerge('task-2', root, { progress: (text) => progress.push(text) });
  const printed = second.lines.map((line) => line.text).join('\n');
  assert.equal(second.failed, true);
  assert.deepEqual(progress, ['Checking the combined result with 1 merged task(s): `node check-2.mjs`']);
  assert.match(printed, /✖ Combined with the work merged since it started, `node check-2\.mjs` fails/);
  assert.match(printed, /It clashes with task-1 \(Rename price to getPrice\)\./);
  assertClean(root, head);
  assert.equal(taskOf(root, 'task-2').status, 'pending');
  assert.match(taskOf(root, 'task-2').notes, /It clashes with task-1/);
  assert.match(readText(path.join(dir2, 'price.js')), /getPrice/);

  await start(root, 'task-2');
  write(dir2, 'total.js', "import { getPrice } from './price.js';\n"
    + 'export const total = (xs) => xs.reduce((a, x) => a + getPrice(x), 0);\n');
  assert.equal((await complete(root, 'task-2')).ok, true);
  const third = await merge(root, 'task-2');
  assert.equal(third.failed, false, JSON.stringify(third.body));
  assert.equal(third.body.combined.checks.length, 2);
  assert.equal(third.body.combined.commit, headOf(root));
  assert.equal(loadMerges(root).at(-1).commit, headOf(root));
  console.log('  ok the issue example is refused with task-1 named, and the fixed retry lands on the checked commit');
}

{
  const root = makeProject('once');
  commitAll(root, 'base');
  const runs = path.join(testHome, 'once-runs.log');
  setPlan(root, [makeTask('task-1', 'node count.mjs', { status: 'pending' })]);
  await finishTask(root, 'task-1', { 'one.txt': '1\n', 'count.mjs': logScript(runs, 'run') });
  const res = await merge(root, 'task-1');
  assert.equal(res.failed, false, JSON.stringify(res.body));
  assert.equal(fs.readFileSync(runs, 'utf8'), 'run\n');
  console.log('  ok a check runs once at complete when nothing was merged since the start');
}

{
  const root = makeProject('stale');
  writeConfig(root, { checks: { project: ['node project.mjs'] } });
  write(root, 'project.mjs', failsWhen('broken.txt'));
  commitAll(root, 'base');
  setPlan(root, [makeTask('task-1', 'node check-1.mjs', { status: 'pending' })]);
  await finishTask(root, 'task-1', { 'one.txt': '1\n', 'check-1.mjs': EXIT_OK });
  write(root, 'broken.txt', 'added by a person\n');
  commitAll(root, 'person change on main');
  const head = headOf(root);
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const res = await merge(root, 'task-1');
    assert.equal(res.failed, true);
    assert.match(res.body.error, /fails even without combining, in a fresh checkout of the receiving branch/);
    assert.doesNotMatch(res.body.error, /changed after/);
    assert.equal(taskOf(root, 'task-1').status, 'completed');
    assertClean(root, head);
  }
  console.log('  ok a check that already fails on the receiving branch is refused again, not as changed');
}

{
  const root = makeProject('slow');
  commitAll(root, 'base');
  const slow = "import fs from 'node:fs';\nif (fs.existsSync('busy.txt')) setTimeout(() => {}, 10000);\n";
  setPlan(root, [
    makeTask('task-1', 'node slow.mjs', { status: 'pending', verifyTimeoutMs: 1000 }),
    makeTask('task-2', 'node check-2.mjs', { status: 'pending' }),
  ]);
  await finishTask(root, 'task-2', { 'busy.txt': 'busy\n', 'check-2.mjs': EXIT_OK });
  await finishTask(root, 'task-1', { 'one.txt': '1\n', 'slow.mjs': slow });
  assert.equal((await merge(root, 'task-1')).failed, false);
  const head = headOf(root);
  const res = await merge(root, 'task-2');
  assert.equal(res.failed, true);
  assert.match(res.body.error, /ran out of time on the combined result, so nothing was merged/);
  assert.equal(taskOf(root, 'task-2').status, 'completed');
  assertClean(root, head);
  console.log('  ok a combined check that times out refuses the merge and keeps the task completed');
}

{
  const root = makeProject('moved');
  commitAll(root, 'base');
  const runs = path.join(testHome, 'moved-runs.log');
  const marker = path.join(testHome, 'moved-once.txt');
  const mover = [
    "import fs from 'node:fs';",
    "import { execFileSync } from 'node:child_process';",
    `fs.appendFileSync(${JSON.stringify(runs)}, 'run\\n');`,
    `if (fs.existsSync('trigger.txt') && !fs.existsSync(${JSON.stringify(marker)})) {`,
    `  fs.writeFileSync(${JSON.stringify(marker)}, 'moved\\n');`,
    "  execFileSync('git', ['commit', '--allow-empty', '-q', '-m', 'person commit during the check'],",
    `    { cwd: ${JSON.stringify(root)} });`,
    '}',
    '',
  ].join('\n');
  setPlan(root, [
    makeTask('task-1', 'node mover.mjs', { status: 'pending' }),
    makeTask('task-2', 'node check-2.mjs', { status: 'pending' }),
  ]);
  await finishTask(root, 'task-2', { 'trigger.txt': 'go\n', 'check-2.mjs': EXIT_OK });
  await finishTask(root, 'task-1', { 'one.txt': '1\n', 'mover.mjs': mover });
  assert.equal((await merge(root, 'task-1')).failed, false);
  const before = headOf(root);
  const res = await merge(root, 'task-2');
  assert.equal(res.failed, false, JSON.stringify(res.body));
  assert.equal(fs.readFileSync(runs, 'utf8'), 'run\nrun\nrun\n', 'complete, then the check twice');
  assert.equal(git(root, 'log', '-1', '--format=%s', 'HEAD^1'), 'person commit during the check');
  assert.equal(git(root, 'rev-parse', 'HEAD^1^1'), before);
  assert.equal(res.body.combined.commit, headOf(root));
  console.log('  ok when main moves during the check, the merge checks the new commit and lands on it');
}

{
  const root = makeProject('parallel');
  commitAll(root, 'base');
  const log = path.join(testHome, 'parallel-log.txt');
  const timed = (name) => [
    "import fs from 'node:fs';",
    `fs.appendFileSync(${JSON.stringify(log)}, 'start ${name}\\n');`,
    'Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 300);',
    `fs.appendFileSync(${JSON.stringify(log)}, 'end ${name}\\n');`,
    '',
  ].join('\n');
  const ids = ['task-1', 'task-2', 'task-3'];
  setPlan(root, ids.map((id) => makeTask(id, `node check-${id}.mjs`, { status: 'pending' })));
  await finishTask(root, 'task-2', { 'two.txt': '2\n', 'check-task-2.mjs': timed('task-2') });
  await finishTask(root, 'task-3', { 'three.txt': '3\n', 'check-task-3.mjs': timed('task-3') });
  await finishTask(root, 'task-1', { 'one.txt': '1\n', 'check-task-1.mjs': timed('task-1') });
  assert.equal((await merge(root, 'task-1')).failed, false);
  const [a, b] = await Promise.all([merge(root, 'task-2'), merge(root, 'task-3')]);
  assert.equal(a.failed, false, JSON.stringify(a.body));
  assert.equal(b.failed, false, JSON.stringify(b.body));
  const lines = fs.readFileSync(log, 'utf8').trim().split('\n');
  lines.forEach((line, i) => assert.match(line, i % 2 === 0 ? /^start / : /^end /));
  for (let i = 0; i < lines.length; i += 2) assert.equal(lines[i].slice(6), lines[i + 1].slice(4));
  console.log('  ok two merges started together run one after the other, and their checks never overlap');
}

// Task 2 clashes with task 1, whose check fails once two.txt exists. Task 2 starts before task 1 merges.
async function clashingPair(name) {
  const root = makeProject(name);
  commitAll(root, 'base');
  setPlan(root, [
    makeTask('task-1', 'node check-1.mjs', { status: 'pending', title: 'Write one' }),
    makeTask('task-2', 'node check-2.mjs', { status: 'pending', title: 'Write two' }),
  ]);
  await finishTask(root, 'task-2', { 'two.txt': '2\n', 'check-2.mjs': EXIT_OK });
  await finishTask(root, 'task-1', { 'one.txt': '1\n', 'check-1.mjs': failsWhen('two.txt') });
  assert.equal((await merge(root, 'task-1')).failed, false);
  return root;
}

{
  const root = await clashingPair('blocked');
  const head = headOf(root);
  let res = null;
  for (let clash = 1; clash <= 3; clash += 1) {
    if (clash > 1) {
      await start(root, 'task-2');
      assert.equal((await complete(root, 'task-2')).ok, true);
    }
    res = await merge(root, 'task-2');
    assert.equal(res.failed, true);
    assert.equal(res.body.clash, 'task-1');
    assert.equal(headOf(root), head);
  }
  assert.equal(taskOf(root, 'task-2').status, 'blocked');
  const release = 'task-2 is blocked after three clashes. A person releases it with '
    + '`nativ task start task-2 --force` in a terminal.';
  assert.ok(res.body.error.includes(release), res.body.error);
  const worktree = 'Also its worktree now holds the combined code: fix it there, complete it and merge again.';
  assert.ok(res.body.error.endsWith(worktree), res.body.error);
  console.log('  ok the third clash of the same base blocks the task, and says how a person releases it');
}

{
  // A task still in progress is not sent back by the plan: the clash is reported, the plan stays as it is.
  const root = makeProject('in-progress');
  commitAll(root, 'base');
  setPlan(root, [
    makeTask('task-1', 'node check-1.mjs', { status: 'pending' }),
    makeTask('task-2', 'node check-2.mjs', { status: 'pending' }),
  ]);
  const dir = await createWorktree(root, 'task-2');
  await start(root, 'task-2');
  write(dir, 'two.txt', '2\n');
  write(dir, 'check-2.mjs', EXIT_OK);
  await finishTask(root, 'task-1', { 'one.txt': '1\n', 'check-1.mjs': failsWhen('two.txt') });
  assert.equal((await merge(root, 'task-1')).failed, false);
  const outcome = await mergeChecked(root, 'task-2');
  assert.equal(outcome.merged, false);
  assert.equal(outcome.clash, 'task-1');
  const said = 'task-2 stays in progress and its worktree now holds the combined code: '
    + 'fix it there, complete it and merge again.';
  assert.ok(outcome.message.endsWith(said), outcome.message);
  assert.equal(taskOf(root, 'task-2').status, 'in_progress');
  assert.equal(taskOf(root, 'task-2').notes, '');
  assert.equal(readText(path.join(dir, 'one.txt')), '1\n');
  console.log('  ok a clash on a task still in progress is reported, and the plan does not change');
}

{
  const root = await clashingPair('save-fails');
  const head = headOf(root);
  const res = await withFullDisk(() => merge(root, 'task-2'));
  assert.equal(res.failed, true);
  const text = 'Nothing was merged, but task-2 still says completed because the plan could not be saved: ENOSPC';
  assert.ok(res.body.error.includes(text), res.body.error);
  assert.equal(taskOf(root, 'task-2').status, 'completed');
  assert.equal(loadMerges(root).at(-1).outcome, 'clash');
  assertClean(root, head);
  console.log('  ok a plan that cannot be saved after a clash says nothing was merged and the task is still completed');
}

{
  const root = await clashingPair('forced');
  const res = await merge(root, 'task-2', { force: true });
  assert.equal(res.failed, false, JSON.stringify(res.body));
  assert.equal(res.body.combined, undefined);
  const record = loadMerges(root).at(-1);
  assert.equal(record.outcome, 'merged');
  assert.equal(record.checks, undefined);
  assert.ok(git(root, 'rev-list', 'HEAD').split('\n').includes(record.commit));
  console.log('  ok --force merges without a check and still leaves a record');
}

{
  // Every run commits to main, so each combined result is stale by the time it is checked.
  const root = makeProject('kept-moving');
  commitAll(root, 'base');
  const runs = path.join(testHome, 'kept-moving-runs.log');
  const flag = path.join(testHome, 'kept-moving-on.txt');
  const mover = [
    "import fs from 'node:fs';",
    "import { execFileSync } from 'node:child_process';",
    `if (fs.existsSync(${JSON.stringify(flag)})) {`,
    `  fs.appendFileSync(${JSON.stringify(runs)}, 'run\\n');`,
    "  execFileSync('git', ['commit', '--allow-empty', '-q', '-m', 'person commit during the check'],",
    `    { cwd: ${JSON.stringify(root)} });`,
    '}',
    '',
  ].join('\n');
  setPlan(root, [
    makeTask('task-1', 'node check-1.mjs', { status: 'pending' }),
    makeTask('task-2', 'node mover.mjs', { status: 'pending' }),
  ]);
  await finishTask(root, 'task-1', { 'one.txt': '1\n', 'check-1.mjs': EXIT_OK });
  const dir = await finishTask(root, 'task-2', { 'two.txt': '2\n', 'mover.mjs': mover });
  assert.equal((await merge(root, 'task-1')).failed, false);
  const landed = headOf(root);
  fs.writeFileSync(flag, 'on\n');
  const res = await merge(root, 'task-2');
  assert.equal(res.failed, true);
  assert.match(res.body.error, /main kept moving while the merge was checked\. Run the merge again\./);
  assert.equal(fs.readFileSync(runs, 'utf8'), 'run\nrun\nrun\nrun\n', 'one run per attempt, four attempts in all');
  assert.equal(git(root, 'rev-list', '--count', `${landed}..HEAD`), '4');
  assert.equal(fs.existsSync(path.join(root, 'two.txt')), false);
  assert.equal(taskOf(root, 'task-2').status, 'completed');
  assert.equal(git(root, 'show', `${branchOf('task-2')}:two.txt`), '2');
  assert.equal(fs.readFileSync(path.join(dir, 'two.txt'), 'utf8'), '2\n');
  assertClean(root, headOf(root));
  console.log('  ok a check that keeps moving the branch stops after four attempts and keeps the work');
}

{
  // A merge that finds another merge running is refused at once, with the reason, and nothing moves.
  const root = makeProject('locked');
  commitAll(root, 'base');
  const head = headOf(root);
  const noRetries = { stale: 60_000, retries: 0 };
  await withMergeLock(root, async () => {
    await assert.rejects(withMergeLock(root, () => 'ran', noRetries), (err) => err instanceof WorktreeMergeError
      && /Another merge in this project has been running/.test(err.message));
  });
  assertClean(root, head);
  console.log('  ok a merge that finds the lock held is refused with the reason, and nothing moves');
}

console.log('Combined merge passed');
