import { testHome } from './helpers/test-home.mjs';
import assert from 'node:assert/strict';
import { mergeChecked } from '../dist/runner/checked-merge.js';
import {
  EXIT_OK, assertClean, commitAll, complete, createWorktree, failsWhen, finishTask, git, handMerge, headOf,
  makeProject, makeTask, merge, openMilestone, setPlan, start, write,
} from './helpers/merge-fixture.mjs';

console.log('--- Combined check names the right task along any history ---');

// Four tasks that all start from the same base: task-1 breaks task-3's check, task-2 and task-4 are harmless.
async function fourTasks(root) {
  commitAll(root, 'base');
  setPlan(root, [
    makeTask('task-1', 'node check-1.mjs', { status: 'pending', title: 'Write the blocker' }),
    makeTask('task-2', 'node check-2.mjs', { status: 'pending', title: 'Write two' }),
    makeTask('task-3', 'node check-3.mjs', { status: 'pending', title: 'Add three' }),
    makeTask('task-4', 'node check-4.mjs', { status: 'pending', title: 'Write four' }),
  ]);
  await finishTask(root, 'task-1', { 'blocker.txt': 'stop\n', 'check-1.mjs': EXIT_OK });
  await finishTask(root, 'task-2', { 'two.txt': '2\n', 'check-2.mjs': EXIT_OK });
  await finishTask(root, 'task-3', { 'check-3.mjs': failsWhen('blocker.txt') });
  await finishTask(root, 'task-4', { 'four.txt': '4\n', 'check-4.mjs': EXIT_OK });
}

{
  // task-1 lands on main, task-2 on a milestone that started before it, task-4 on main, then the milestone
  // is merged into main by hand. The clash of task-3 is task-1: the search does not blame the newest records.
  const root = makeProject('reproduction');
  await fourTasks(root);
  const milestone = openMilestone(root, 'milestone-reproduction');
  assert.equal((await merge(root, 'task-1')).failed, false);
  assert.equal((await mergeChecked(root, 'task-2', { intoDir: milestone })).merged, true);
  assert.equal((await merge(root, 'task-4')).failed, false);
  handMerge(root, 'milestone-reproduction');
  const head = headOf(root);
  const res = await merge(root, 'task-3');
  assert.equal(res.failed, true);
  assert.equal(res.body.clash, 'task-1');
  assert.match(res.body.error, /It clashes with task-1 \(Write the blocker\)\./);
  assertClean(root, head);
  console.log('  ok a milestone merged by hand is searched along main, and the clash names task-1');
}

{
  // task-2 is force-merged after task-1 broke the check. The forced merge has no check, so it must not take the blame.
  const root = makeProject('forced-history');
  await fourTasks(root);
  assert.equal((await merge(root, 'task-1')).failed, false);
  assert.equal((await merge(root, 'task-2', { force: true })).failed, false);
  const head = headOf(root);
  const res = await merge(root, 'task-3');
  assert.equal(res.failed, true);
  assert.equal(res.body.clash, 'task-1');
  assertClean(root, head);
  console.log('  ok a forced merge after the breaking task does not take the blame, the clash names task-1');
}

{
  // task-1 and task-2 reach main in one hand merge of the milestone. Either one may break task-3, so both are named.
  const root = makeProject('together');
  await fourTasks(root);
  const milestone = openMilestone(root, 'milestone-together');
  assert.equal((await merge(root, 'task-4')).failed, false);
  assert.equal((await mergeChecked(root, 'task-1', { intoDir: milestone })).merged, true);
  assert.equal((await mergeChecked(root, 'task-2', { intoDir: milestone })).merged, true);
  handMerge(root, 'milestone-together');
  const head = headOf(root);
  const res = await merge(root, 'task-3');
  assert.equal(res.failed, true);
  assert.equal(res.body.clash, 'one of task-1, task-2');
  assert.match(res.body.error, /It clashes with one of task-1 \(Write the blocker\), task-2 \(Write two\)\./);
  assertClean(root, head);
  console.log('  ok two tasks that arrived in one merge are both named, with their titles');
}

{
  // task-1 has three own commits that reach main by fast-forward, and the middle one breaks task-3.
  // The three commits are one task, not three clashes; task-2 lands after it as a real merge.
  const root = makeProject('three-commits');
  commitAll(root, 'base');
  setPlan(root, [
    makeTask('task-1', 'node check-1.mjs', { status: 'pending', title: 'Write three commits' }),
    makeTask('task-2', 'node check-2.mjs', { status: 'pending', title: 'Write two' }),
    makeTask('task-3', 'node check-3.mjs', { status: 'pending', title: 'Add three' }),
  ]);
  const dir = await createWorktree(root, 'task-1');
  await start(root, 'task-1');
  write(dir, 'check-1.mjs', EXIT_OK);
  commitAll(dir, 'first own commit');
  write(dir, 'blocker.txt', 'stop\n');
  commitAll(dir, 'second own commit');
  write(dir, 'third.txt', '3\n');
  commitAll(dir, 'third own commit');
  await finishTask(root, 'task-2', { 'two.txt': '2\n', 'check-2.mjs': EXIT_OK });
  await finishTask(root, 'task-3', { 'check-3.mjs': failsWhen('blocker.txt') });
  assert.equal((await complete(root, 'task-1')).ok, true);
  const tip = git(dir, 'rev-parse', 'HEAD');
  assert.equal((await merge(root, 'task-1')).failed, false);
  assert.equal(headOf(root), tip, 'task-1 landed by fast-forward');
  assert.equal((await merge(root, 'task-2')).failed, false);
  const head = headOf(root);
  const res = await merge(root, 'task-3');
  assert.equal(res.failed, true);
  assert.equal(res.body.clash, 'task-1');
  assertClean(root, head);
  console.log('  ok an agent branch with three own commits that landed by fast-forward is named as one task');
}

{
  // A person's commit lands between two merged tasks and breaks task-3's check, so it is named as the change.
  const root = makeProject('plain-between');
  commitAll(root, 'base');
  setPlan(root, [
    makeTask('task-1', 'node check-1.mjs', { status: 'pending', title: 'Write one' }),
    makeTask('task-2', 'node check-2.mjs', { status: 'pending', title: 'Write two' }),
    makeTask('task-3', 'node check-3.mjs', { status: 'pending', title: 'Add three' }),
  ]);
  await finishTask(root, 'task-1', { 'one.txt': '1\n', 'check-1.mjs': EXIT_OK });
  await finishTask(root, 'task-2', { 'two.txt': '2\n', 'check-2.mjs': EXIT_OK });
  await finishTask(root, 'task-3', { 'check-3.mjs': failsWhen('blocker.txt') });
  assert.equal((await merge(root, 'task-1')).failed, false);
  write(root, 'blocker.txt', 'added by a person\n');
  commitAll(root, 'person change on main');
  assert.equal((await merge(root, 'task-2')).failed, false);
  const head = headOf(root);
  const res = await merge(root, 'task-3');
  assert.equal(res.failed, true);
  assert.equal(res.body.clash, 'other changes on main');
  assertClean(root, head);
  console.log('  ok a plain commit between two merged tasks is named as other changes on main');
}

console.log('Combined history passed');
