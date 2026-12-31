import { testHome } from './helpers/test-home.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { defaultQueueDeps, loadQueueConfig } from '../dist/commands/queue.js';
import { runWorktreeMerge } from '../dist/commands/worktree.js';
import { ensureMilestoneBranch } from '../dist/runner/milestone-branch.js';
import { mergeWorktreeStep } from '../dist/runner/run-lifecycle.js';
import {
  commitAll, complete, finishTask, git, headOf, makeProject, makeTask, merge, setPlan, start, taskOf, write,
} from './helpers/merge-fixture.mjs';

console.log('--- Queue and automatic merges use the combined check ---');

// The issue example: task-1 renames price, task-2 adds a caller of price; each passes on its own.
async function issueProject(name) {
  const root = makeProject(name);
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
  return { root, dir2 };
}

// A check that writes a start and an end line around a short wait, so overlapping checks show in the log.
function timedCheck(id, file) {
  return [
    "import fs from 'node:fs';",
    `const log = ${JSON.stringify(file)};`,
    `fs.appendFileSync(log, ${JSON.stringify(`start ${id}\n`)});`,
    'await new Promise((done) => setTimeout(done, 300));',
    `fs.appendFileSync(log, ${JSON.stringify(`end ${id}\n`)});`,
    '',
  ].join('\n');
}

// Each check ends before the next one starts, so two merges never check at the same time.
function assertNoOverlap(lines) {
  let running = null;
  for (const line of lines) {
    const [kind, id] = line.split(' ');
    if (kind === 'start') {
      assert.equal(running, null, `${id} started while ${running} was still running`);
      running = id;
    } else {
      assert.equal(running, id, `${id} ended without starting`);
      running = null;
    }
  }
}

{
  const { root, dir2 } = await issueProject('queue-issue');
  const printed = [];
  const deps = defaultQueueDeps(root, loadQueueConfig(root), {}, (line) => printed.push(line));
  const milestone = ensureMilestoneBranch(root, {}, 'm1');
  assert.deepEqual(await deps.merge('task-1', milestone.worktreeDir), { merged: true });
  const before = git(root, 'rev-parse', milestone.branch);
  assert.deepEqual(await deps.merge('task-2', milestone.worktreeDir), { merged: false, sentBack: true });
  assert.equal(git(root, 'rev-parse', milestone.branch), before, 'the milestone branch did not move');
  assert.match(printed.join('\n'), /It clashes with task-1/);
  assert.match(printed.join('\n'), /Nothing was merged/);
  assert.equal(taskOf(root, 'task-2').status, 'pending');

  await start(root, 'task-2');
  write(dir2, 'total.js', "import { getPrice } from './price.js';\n"
    + 'export const total = (xs) => xs.reduce((a, x) => a + getPrice(x), 0);\n');
  assert.equal((await complete(root, 'task-2')).ok, true);
  assert.deepEqual(await deps.merge('task-2', milestone.worktreeDir), { merged: true });
  assert.notEqual(git(root, 'rev-parse', milestone.branch), before, 'the fixed task lands on the milestone');
  console.log('  ok a queue merge that clashes sends the task back and leaves the milestone branch as it was');
}

{
  const root = makeProject('queue-lock');
  const log = path.join(testHome, 'queue-lock-checks.log');
  commitAll(root, 'base');
  const tasks = ['task-1', 'task-2', 'task-3'];
  setPlan(root, tasks.map((id) => makeTask(id, `node check-${id}.mjs`, { status: 'pending' })));
  for (const id of ['task-1', 'task-2', 'task-3']) {
    await finishTask(root, id, { [`${id}.txt`]: `${id}\n`, [`check-${id}.mjs`]: timedCheck(id, log) });
  }
  const milestone = ensureMilestoneBranch(root, {}, 'm1');
  const deps = defaultQueueDeps(root, loadQueueConfig(root), {});
  assert.deepEqual(await deps.merge('task-1', milestone.worktreeDir), { merged: true });
  write(root, 'notes.txt', 'main moved after the tasks started\n');
  commitAll(root, 'main moved');
  fs.writeFileSync(log, '');
  const [queued, byHand] = await Promise.all([
    deps.merge('task-2', milestone.worktreeDir),
    runWorktreeMerge('task-3', root, { json: true }),
  ]);
  assert.deepEqual(queued, { merged: true });
  assert.equal(byHand?.merged, true, 'the merge by hand landed');
  const lines = fs.readFileSync(log, 'utf8').trim().split('\n');
  assert.ok(lines.includes('start task-2') && lines.includes('start task-3'), `both merges checked: ${lines}`);
  assertNoOverlap(lines);
  console.log('  ok a queue merge and a merge by hand take turns, so their checks never overlap');
}

{
  const { root } = await issueProject('queue-step');
  assert.equal((await merge(root, 'task-1')).failed, false);
  const head = headOf(root);
  const logged = [];
  const run = { record: { taskId: 'task-2' } };
  const log = (_run, stream, chunk) => logged.push(chunk);
  await assert.rejects(
    () => mergeWorktreeStep(root, run, taskOf(root, 'task-2'), log),
    /It clashes with task-1 \(Rename price to getPrice\)/,
  );
  assert.equal(headOf(root), head, 'the receiving branch did not move');
  assert.ok(logged.some((chunk) => /Checking the combined result/.test(chunk)), 'the check progress is logged');
  console.log('  ok an automatic merge that clashes fails with the name of the other task');
}

console.log('Queue combined merge tests passed.');
