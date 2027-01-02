import { testHome } from './helpers/test-home.mjs';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import assert from 'node:assert/strict';

// Run with `npx tsx tests/test-studio-worktree-actions.mjs`: worktree actions in the task drawer.
import { worktreeActionsScript } from '../src/server/studio-ui/shell/worktree-actions.ts';
import { detailScript } from '../src/server/studio-ui/shell/detail.ts';
import { handleWorktreeAction } from '../dist/server/routes/worktree-routes.js';
import { runCaptured } from '../dist/server/cli-runner.js';
import { HttpError } from '../dist/server/http-utils.js';
import {
  EXIT_OK, commitAll, failsWhen, finishTask, makeProject, makeTask, setPlan,
} from './helpers/merge-fixture.mjs';

assert.ok(detailScript.includes(worktreeActionsScript), 'detail script carries the module');
assert.ok(!worktreeActionsScript.includes('`') && !worktreeActionsScript.includes('${'), 'no template syntax');

function load(human, worktrees) {
  const calls = { confirm: [], diff: [], post: [], toast: [] };
  const ctx = {
    Studio: { hasKey: () => human },
    pipe: { worktrees, busy: {}, session: { human } },
    esc: (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;'),
    taskById: () => ({ status: 'completed' }),
    refreshDetail() {},
    confirmDialog: (o, ok) => calls.confirm.push([o, ok]),
    openConsole: (...a) => calls.diff.push(a),
    postJson: (u, b) => { calls.post.push([u, b]); return new Promise(() => {}); },
    toast: (m) => calls.toast.push(m),
    fetchPipeline() {},
  };
  vm.runInNewContext(worktreeActionsScript, ctx);
  return { S: ctx.Studio, ctx, calls };
}

const wt = { isAgentWorktree: true, taskId: 'task-9', branch: 'agent/task-task-9', changedFiles: 4, aheadOfDev: 2 };
const keyed = load(true, [wt]);
const html = keyed.S.worktreeActions({ id: 'task-9' });
for (const s of ['Copy of the code', 'agent/task-task-9', '>4<', '>2<', 'View changes', 'Merge', 'Remove']) {
  assert.ok(html.includes(s), 'block has ' + s);
}
assert.equal(keyed.S.worktreeActions('agent/task-task-9'), html, 'branch gives the same block');
assert.equal(keyed.S.worktreeActions({ id: 'task-none' }), '', 'no worktree, no block');

const noKey = load(false, [wt]).S.worktreeActions('task-9');
assert.ok(noKey.includes('View changes'), 'diff stays without key');
assert.ok(!noKey.includes('wt-merge') && !noKey.includes('wt-remove'), 'merge and remove hidden');

keyed.S.worktreeAct('wt-diff', 'task-9');
assert.equal(keyed.calls.diff[0].join(), 'task-9,false,diff');
keyed.S.worktreeAct('wt-merge', 'task-9');
assert.equal(keyed.calls.confirm[0][0].title, 'Merge to Main');
assert.equal(keyed.calls.post.length, 0, 'merge waits for confirm');
keyed.calls.confirm[0][1]();
assert.equal(JSON.stringify(keyed.calls.post[0]),
  JSON.stringify(['/api/pipeline/worktrees/action', { action: 'merge', taskId: 'task-9' }]));
assert.ok(keyed.S.worktreeActions('task-9').includes('Merging...'), 'pending text');
keyed.S.worktreeAct('wt-remove', 'task-9');
assert.equal(keyed.calls.confirm[1][0].danger, true, 'remove is a danger confirm');

const blocked = load(true, [{ ...wt, mergeEligible: false, mergeBlockedReason: 'Tests fail' }]);
assert.match(blocked.S.worktreeActions('task-9'), /wt-merge[^>]*disabled title="Tests fail"/, 'refusal text');

// The merge route: a merge checks outside the captured queue, so another captured run answers during it.
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const started = path.join(testHome, 'merge-check-started.txt');
const released = path.join(testHome, 'merge-check-released.txt');
// Waits for the test only when the merged task's file is there, which is the combined check.
const slowCombinedCheck = [
  "import fs from 'node:fs';",
  'const sleep = (ms) => new Promise((done) => setTimeout(done, ms));',
  "if (fs.existsSync('one.txt')) {",
  `  fs.writeFileSync(${JSON.stringify(started)}, 'started');`,
  `  for (let i = 0; i < 500 && !fs.existsSync(${JSON.stringify(released)}); i += 1) await sleep(20);`,
  '}',
  '',
].join('\n');

{
  const root = makeProject('studio-merge-slow');
  commitAll(root, 'base');
  setPlan(root, [
    makeTask('task-1', 'node check-1.mjs', { status: 'pending' }),
    makeTask('task-2', 'node check-2.mjs', { status: 'pending' }),
  ]);
  await finishTask(root, 'task-2', { 'two.txt': '2\n', 'check-2.mjs': slowCombinedCheck });
  await finishTask(root, 'task-1', { 'one.txt': '1\n', 'check-1.mjs': EXIT_OK });
  await handleWorktreeAction(root, { action: 'merge', taskId: 'task-1' });
  let settled = false;
  const merging = handleWorktreeAction(root, { action: 'merge', taskId: 'task-2' }).finally(() => {
    settled = true;
  });
  for (let i = 0; i < 500 && !fs.existsSync(started); i += 1) await sleep(20);
  assert.ok(fs.existsSync(started), 'the combined check of task-2 is running');
  const other = await runCaptured(async () => 'answered');
  assert.equal(other.result, 'answered');
  assert.equal(settled, false, 'another captured run answers while the merge still checks');
  fs.writeFileSync(released, 'go');
  const reply = await merging;
  assert.equal(reply.ok, true);
  assert.match(reply.message, /task-2/);
  console.log('  ok a merge with a slow combined check does not hold the captured runs');
}

{
  const root = makeProject('studio-merge-clash');
  commitAll(root, 'base');
  setPlan(root, [
    makeTask('task-1', 'node check-1.mjs', { status: 'pending', title: 'Write one' }),
    makeTask('task-2', 'node check-2.mjs', { status: 'pending', title: 'Write two' }),
  ]);
  await finishTask(root, 'task-2', { 'two.txt': '2\n', 'check-2.mjs': EXIT_OK });
  await finishTask(root, 'task-1', { 'one.txt': '1\n', 'check-1.mjs': failsWhen('two.txt') });
  await handleWorktreeAction(root, { action: 'merge', taskId: 'task-1' });
  await assert.rejects(handleWorktreeAction(root, { action: 'merge', taskId: 'task-2' }), (err) => {
    assert.ok(err instanceof HttpError);
    assert.equal(err.status, 400);
    assert.equal(err.code, 'WORKTREE_ACTION_FAILED');
    assert.match(err.message, /It clashes with task-1 \(Write one\)\./);
    return true;
  });
  console.log('  ok a clash is a 400 with its code and the clash text');
}

console.log('worktree actions ok');
