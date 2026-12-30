import { testHome } from './helpers/test-home.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { WorktreeMergeError, commitPendingWork, mergeAgentWorktree } from '../dist/core/worktree-merge.js';
import {
  assertClean, branchOf, check, commitAll, git, landTask, makeProject, makeTask, setPlan, work, worktreesOf,
  write, writeConfig,
} from './helpers/merge-fixture.mjs';

console.log('--- Combined check before a merge ---');

const EXIT_OK = 'process.exit(0);\n';
// A check that fails once the file is merged in.
const failsWhen = (file) => `import fs from 'node:fs';\nif (fs.existsSync('${file}')) process.exit(1);\n`;
const refused = (err) => err instanceof WorktreeMergeError && err.workPreserved === true
  && /changed while its combined result was checked/.test(err.message);

{
  const root = makeProject('issue');
  write(root, 'price.js', 'export const price = (n) => n * 2;\n');
  commitAll(root, 'base');
  const task2 = makeTask('task-2', 'node new-caller.mjs');
  setPlan(root, [makeTask('task-1', 'node check-1.mjs', { status: 'completed' }), task2]);
  await work(root, 'task-1', {
    'price.js': 'export const getPrice = (n) => n * 2;\n',
    'check-1.mjs': "import { getPrice } from './price.js';\nif (getPrice(2) !== 4) process.exit(1);\n",
  });
  await work(root, 'task-2', {
    'new-caller.mjs': "import { price } from './price.js';\nif (price(3) !== 6) process.exit(1);\n",
  });
  landTask(root, 'task-1', 'node check-1.mjs');
  const head = git(root, 'rev-parse', 'HEAD');
  const outcome = await check(root, task2);
  assert.equal(outcome.ok, false);
  assert.equal(outcome.kind, 'clash');
  assert.equal(outcome.clash, 'task-1');
  assert.equal(outcome.command, 'node new-caller.mjs');
  assert.deepEqual(outcome.checks, [{ command: 'node new-caller.mjs', taskId: 'task-2', ok: false }]);
  assertClean(root, head);
  console.log('  ok the issue example is a clash that names task-1, and the receiving branch does not move');
}

{
  const root = makeProject('pass');
  writeConfig(root, {
    verifyPhases: [{ name: 'lint', run: 'node lint.mjs' }], checks: { project: ['node project.mjs'] },
  });
  write(root, 'lint.mjs', EXIT_OK);
  write(root, 'project.mjs', EXIT_OK);
  commitAll(root, 'base');
  const task2 = makeTask('task-2', 'node check-2.mjs');
  setPlan(root, [makeTask('task-1', 'node check-1.mjs', { status: 'completed' }), task2]);
  await work(root, 'task-1', { 'one.txt': '1\n', 'check-1.mjs': EXIT_OK });
  await work(root, 'task-2', { 'two.txt': '2\n', 'check-2.mjs': EXIT_OK });
  landTask(root, 'task-1', 'node check-1.mjs');
  const head = git(root, 'rev-parse', 'HEAD');
  const outcome = await check(root, task2);
  assert.equal(outcome.ok, true, JSON.stringify(outcome));
  assert.deepEqual(outcome.checks, [
    { command: 'verify phases', ok: true },
    { command: 'node check-2.mjs', taskId: 'task-2', ok: true },
    { command: 'node project.mjs', ok: true },
    { command: 'node check-1.mjs', taskId: 'task-1', ok: true },
  ]);
  const tip = git(root, 'rev-parse', branchOf('task-2'));
  assert.equal(git(root, 'rev-list', '--parents', '-n', '1', outcome.commit), `${outcome.commit} ${head} ${tip}`);
  assertClean(root, head);
  mergeAgentWorktree(root, 'task-2', { prepared: outcome.commit });
  assert.equal(git(root, 'rev-parse', 'HEAD'), outcome.commit);
  console.log('  ok a pass gives the commit and the checks in order, and the checked commit lands exactly');
}

// Task 2 passes its combined check against a receiving branch that already has task 1.
async function checkedPass(name) {
  const root = makeProject(name);
  commitAll(root, 'base');
  const task2 = makeTask('task-2', 'node check-2.mjs');
  setPlan(root, [makeTask('task-1', 'node check-1.mjs', { status: 'completed' }), task2]);
  await work(root, 'task-1', { 'one.txt': '1\n', 'check-1.mjs': EXIT_OK });
  const dir = await work(root, 'task-2', { 'two.txt': '2\n', 'check-2.mjs': EXIT_OK });
  landTask(root, 'task-1', 'node check-1.mjs');
  const head = git(root, 'rev-parse', 'HEAD');
  const outcome = await check(root, task2);
  assert.equal(outcome.ok, true, JSON.stringify(outcome));
  return { root, dir, head, commit: outcome.commit };
}

{
  const { root, dir, head, commit } = await checkedPass('stale');
  write(dir, 'more.txt', 'later\n');
  commitAll(dir, 'more work after the check');
  const tip = git(root, 'rev-parse', branchOf('task-2'));
  assert.throws(() => mergeAgentWorktree(root, 'task-2', { prepared: commit }), refused);
  assert.equal(git(root, 'rev-parse', 'HEAD'), head);
  assert.equal(git(root, 'rev-parse', branchOf('task-2')), tip);
  assert.equal(fs.existsSync(path.join(dir, '.git')), true);
  console.log('  ok a merge refuses a branch that got a commit after its check, and loses nothing');
}

{
  const { root, dir, head, commit } = await checkedPass('edit');
  write(dir, 'late.txt', 'typed after the check\n');
  assert.throws(() => mergeAgentWorktree(root, 'task-2', { prepared: commit }), refused);
  assert.equal(git(root, 'rev-parse', 'HEAD'), head);
  assert.equal(git(root, 'show', `${branchOf('task-2')}:late.txt`), 'typed after the check');
  assert.equal(fs.lstatSync(path.join(dir, '.ai')).isSymbolicLink(), true);
  assert.equal(commitPendingWork(root, 'task-none'), null);
  console.log('  ok a merge refuses an uncommitted edit made after its check, commits it, and keeps the links');
}

{
  const root = makeProject('break');
  commitAll(root, 'base');
  const task2 = makeTask('task-2', 'node check-2.mjs');
  setPlan(root, [makeTask('task-1', 'node check-1.mjs', { status: 'completed' }), task2]);
  await work(root, 'task-1', { 'check-1.mjs': failsWhen('legacy.txt') });
  await work(root, 'task-2', { 'legacy.txt': 'kept\n', 'check-2.mjs': EXIT_OK });
  landTask(root, 'task-1', 'node check-1.mjs');
  const head = git(root, 'rev-parse', 'HEAD');
  const outcome = await check(root, task2);
  assert.equal(outcome.kind, 'clash');
  assert.equal(outcome.clash, 'task-1');
  assert.equal(outcome.command, 'node check-1.mjs');
  assert.deepEqual(outcome.checks, [
    { command: 'node check-2.mjs', taskId: 'task-2', ok: true },
    { command: 'node check-1.mjs', taskId: 'task-1', ok: false },
  ]);
  assertClean(root, head);
  console.log('  ok a merged task whose own check breaks is named as the clash');
}

{
  const root = makeProject('search');
  commitAll(root, 'base');
  const task3 = makeTask('task-3', 'node check-3.mjs');
  setPlan(root, [
    makeTask('task-1', 'node check-1.mjs', { status: 'completed' }),
    makeTask('task-2', 'node check-2.mjs', { status: 'completed' }),
    task3,
  ]);
  await work(root, 'task-1', { 'one.txt': '1\n', 'check-1.mjs': EXIT_OK });
  await work(root, 'task-2', { 'blocker.txt': 'stop\n', 'check-2.mjs': EXIT_OK });
  await work(root, 'task-3', { 'check-3.mjs': failsWhen('blocker.txt') });
  landTask(root, 'task-1', 'node check-1.mjs');
  landTask(root, 'task-2', 'node check-2.mjs');
  const head = git(root, 'rev-parse', 'HEAD');
  const outcome = await check(root, task3);
  assert.equal(outcome.kind, 'clash');
  assert.equal(outcome.clash, 'task-2');
  assertClean(root, head);
  console.log('  ok with two merged tasks the search names the second one');
}

{
  const root = makeProject('person');
  commitAll(root, 'base');
  const task1 = makeTask('task-1', 'node check-1.mjs');
  setPlan(root, [task1]);
  await work(root, 'task-1', { 'check-1.mjs': failsWhen('blocker.txt') });
  write(root, 'blocker.txt', 'added by a person\n');
  const head = commitAll(root, 'person change on main');
  const outcome = await check(root, task1, head);
  assert.equal(outcome.kind, 'clash');
  assert.equal(outcome.clash, 'other changes on main');
  assertClean(root, head);
  console.log('  ok a plain commit by a person is named as other changes on main');
}

{
  const root = makeProject('not-clash');
  writeConfig(root, { checks: { project: ['node fail.mjs'] } });
  write(root, 'fail.mjs', 'process.exit(1);\n');
  commitAll(root, 'base');
  const task1 = makeTask('task-1', 'node check-1.mjs');
  setPlan(root, [task1]);
  await work(root, 'task-1', { 'check-1.mjs': EXIT_OK });
  const head = git(root, 'rev-parse', 'HEAD');
  const outcome = await check(root, task1, head);
  assert.equal(outcome.kind, 'not_a_clash');
  assert.equal(outcome.command, 'node fail.mjs');
  assert.deepEqual(outcome.checks, [
    { command: 'node check-1.mjs', taskId: 'task-1', ok: true },
    { command: 'node fail.mjs', ok: false },
  ]);
  assertClean(root, head);
  console.log('  ok a check that already fails on the receiving branch is not a clash');
}

{
  const root = makeProject('slow');
  commitAll(root, 'base');
  const task1 = makeTask('task-1', 'node slow.mjs', { verifyTimeoutMs: 1000 });
  setPlan(root, [task1]);
  await work(root, 'task-1', { 'slow.mjs': 'setTimeout(() => {}, 10000);\n' });
  const head = git(root, 'rev-parse', 'HEAD');
  const outcome = await check(root, task1, head);
  assert.equal(outcome.kind, 'timeout');
  assert.equal(outcome.clash, undefined);
  assert.deepEqual(outcome.checks, [{ command: 'node slow.mjs', taskId: 'task-1', ok: false }]);
  assertClean(root, head);
  console.log('  ok a timed out check is a timeout, with no blame');
}

{
  const root = makeProject('once');
  const counter = path.join(testHome, 'once-runs.txt');
  write(root, 'count.mjs', `import fs from 'node:fs';\nfs.appendFileSync(${JSON.stringify(counter)}, 'run\\n');\n`);
  commitAll(root, 'base');
  const task3 = makeTask('task-3', 'node check-3.mjs');
  setPlan(root, [
    makeTask('task-1', 'node count.mjs', { status: 'completed' }),
    makeTask('task-2', 'node count.mjs', { status: 'completed' }),
    task3,
  ]);
  await work(root, 'task-1', { 'one.txt': '1\n' });
  await work(root, 'task-2', { 'two.txt': '2\n' });
  await work(root, 'task-3', { 'check-3.mjs': EXIT_OK });
  landTask(root, 'task-1', 'node count.mjs');
  landTask(root, 'task-2', 'node count.mjs');
  const head = git(root, 'rev-parse', 'HEAD');
  const outcome = await check(root, task3);
  assert.equal(outcome.ok, true, JSON.stringify(outcome));
  assert.deepEqual(outcome.checks, [
    { command: 'node check-3.mjs', taskId: 'task-3', ok: true },
    { command: 'node count.mjs', taskId: 'task-1', ok: true },
  ]);
  assert.equal(fs.readFileSync(counter, 'utf8'), 'run\n');
  assertClean(root, head);
  console.log('  ok a command shared by two merged tasks runs once');
}

{
  const root = makeProject('reopen');
  write(root, 'fail.mjs', 'process.exit(1);\n');
  write(root, 'check-1.mjs', EXIT_OK);
  write(root, 'check-2.mjs', EXIT_OK);
  commitAll(root, 'base');
  const task3 = makeTask('task-3', 'node check-3.mjs');
  setPlan(root, [
    makeTask('task-1', 'node fail.mjs', { status: 'completed' }),
    makeTask('task-2', 'node check-2.mjs', { status: 'completed' }),
    task3,
  ]);
  await work(root, 'task-1', { 'one.txt': '1\n' });
  await work(root, 'task-2', { 'two.txt': '2\n' });
  await work(root, 'task-3', { 'check-3.mjs': EXIT_OK });
  landTask(root, 'task-1', 'node check-1.mjs');
  landTask(root, 'task-2', 'node check-2.mjs');
  // Task 1 is reopened, so its live entry is not completed; task 2 is archived, so only its record is left.
  setPlan(root, [makeTask('task-1', 'node fail.mjs', { status: 'in_progress' }), task3]);
  const head = git(root, 'rev-parse', 'HEAD');
  const outcome = await check(root, task3);
  assert.equal(outcome.ok, true, JSON.stringify(outcome));
  assert.deepEqual(outcome.checks, [
    { command: 'node check-3.mjs', taskId: 'task-3', ok: true },
    { command: 'node check-2.mjs', taskId: 'task-2', ok: true },
  ]);
  assertClean(root, head);
  console.log('  ok a reopened merged task is skipped, and an archived one uses its merge record');
}

{
  const root = makeProject('conflict');
  write(root, 'shared.txt', 'a\n');
  commitAll(root, 'base');
  const task2 = makeTask('task-2', 'node check-2.mjs');
  setPlan(root, [makeTask('task-1', 'node check-1.mjs', { status: 'completed' }), task2]);
  await work(root, 'task-1', { 'shared.txt': 'b\n', 'check-1.mjs': EXIT_OK });
  const dir = await work(root, 'task-2', { 'shared.txt': 'c\n', 'check-2.mjs': EXIT_OK });
  landTask(root, 'task-1', 'node check-1.mjs');
  const head = git(root, 'rev-parse', 'HEAD');
  const tip = git(root, 'rev-parse', branchOf('task-2'));
  await assert.rejects(check(root, task2), (err) => err instanceof WorktreeMergeError
    && err.workPreserved === true && /Merge conflict/.test(err.message));
  assertClean(root, head);
  assert.equal(git(root, 'rev-parse', branchOf('task-2')), tip);
  assert.equal(git(dir, 'status', '--porcelain'), '');
  console.log('  ok a text conflict throws a WorktreeMergeError and loses nothing');
}

{
  const root = makeProject('leftover');
  commitAll(root, 'base');
  const task2 = makeTask('task-2', 'node check-2.mjs');
  setPlan(root, [makeTask('task-1', 'node check-1.mjs', { status: 'completed' }), task2]);
  await work(root, 'task-1', { 'one.txt': '1\n', 'check-1.mjs': EXIT_OK });
  await work(root, 'task-2', { 'two.txt': '2\n', 'check-2.mjs': EXIT_OK });
  landTask(root, 'task-1', 'node check-1.mjs');
  const head = git(root, 'rev-parse', 'HEAD');
  const leftover = path.join(worktreesOf(root), 'merge-task-2');
  git(root, 'worktree', 'add', '--detach', leftover, head);
  write(leftover, 'junk.txt', 'left by a crash\n');
  const outcome = await check(root, task2, head);
  assert.equal(outcome.ok, true, JSON.stringify(outcome));
  assert.equal(fs.existsSync(leftover), false);
  assertClean(root, head);
  console.log('  ok a merge folder left by a crash is removed before the check runs');
}

{
  // The receiving checkout is a milestone branch in its own folder, not the project's main checkout.
  const root = makeProject('into');
  commitAll(root, 'base');
  const task1 = makeTask('task-1', 'node check-1.mjs');
  setPlan(root, [task1]);
  await work(root, 'task-1', { 'check-1.mjs': failsWhen('blocker.txt') });
  const mainHead = git(root, 'rev-parse', 'HEAD');
  const into = path.join(testHome, 'into-milestone');
  git(root, 'worktree', 'add', '-q', '-b', 'milestone', into, 'HEAD');
  write(into, 'blocker.txt', 'added on the milestone\n');
  const target = commitAll(into, 'change on the milestone');
  const outcome = await check(root, task1, target, into);
  assert.equal(outcome.kind, 'clash');
  assert.equal(outcome.clash, 'other changes on milestone');
  assertClean(root, mainHead);
  console.log('  ok with a milestone checkout as the receiving branch, the clash names that branch');
}

{
  const root = makeProject('phase-fails');
  writeConfig(root, { verifyPhases: [{ name: 'lint', run: 'node lint.mjs' }] });
  write(root, 'lint.mjs', 'process.exit(1);\n');
  commitAll(root, 'base');
  const task2 = makeTask('task-2', 'node check-2.mjs');
  setPlan(root, [task2]);
  await work(root, 'task-2', { 'check-2.mjs': EXIT_OK });
  const head = git(root, 'rev-parse', 'HEAD');
  const outcome = await check(root, task2, head);
  assert.equal(outcome.kind, 'not_a_clash');
  assert.equal(outcome.command, 'node lint.mjs');
  assert.deepEqual(outcome.checks, [{ command: 'verify phases', ok: false }]);
  assertClean(root, head);
  console.log('  ok a failing phase is reported by its own command, under verify phases');
}

{
  const root = makeProject('progress');
  writeConfig(root, { checks: { project: ['node project.mjs'] } });
  write(root, 'project.mjs', EXIT_OK);
  commitAll(root, 'base');
  const task2 = makeTask('task-2', 'node check-2.mjs');
  setPlan(root, [makeTask('task-1', 'node check-1.mjs', { status: 'completed' }), task2]);
  await work(root, 'task-1', { 'one.txt': '1\n', 'check-1.mjs': EXIT_OK });
  await work(root, 'task-2', { 'two.txt': '2\n', 'check-2.mjs': EXIT_OK });
  landTask(root, 'task-1', 'node check-1.mjs');
  const calls = [];
  const outcome = await check(root, task2, undefined, undefined, (command, merged) => calls.push([command, merged]));
  assert.equal(outcome.ok, true, JSON.stringify(outcome));
  assert.deepEqual(calls, [
    ['node check-2.mjs', 1],
    ['node project.mjs', 1],
    ['node check-1.mjs', 1],
  ]);
  console.log('  ok each check is announced before it runs, with the number of merged tasks');
}

console.log('Combined check before a merge passed');
