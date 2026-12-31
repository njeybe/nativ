import './helpers/test-home.mjs';
import assert from 'node:assert/strict';
import {
  EXIT_OK, assertClean, commitAll, complete, createWorktree, expectFile, failsWhen, finishTask, git, headOf,
  makeProject, makeTask, merge, setPlan, start, write, writeConfig,
} from './helpers/merge-fixture.mjs';

console.log('--- Combined check names the task it clashes with ---');

{
  const root = makeProject('own-check');
  commitAll(root, 'base');
  setPlan(root, [
    makeTask('task-1', 'node check-1.mjs', { status: 'pending', title: 'Write one' }),
    makeTask('task-2', 'node check-2.mjs', { status: 'pending', title: 'Write two' }),
  ]);
  await finishTask(root, 'task-2', { 'two.txt': '2\n', 'check-2.mjs': EXIT_OK });
  await finishTask(root, 'task-1', { 'one.txt': '1\n', 'check-1.mjs': failsWhen('two.txt') });
  assert.equal((await merge(root, 'task-1')).failed, false);
  const head = headOf(root);
  const first = await merge(root, 'task-2');
  assert.equal(first.failed, true);
  assert.equal(first.body.clash, 'task-1');
  assert.equal(first.body.command, 'node check-1.mjs');
  assert.match(first.body.error, /`node check-1\.mjs` fails/);
  assertClean(root, head);

  await start(root, 'task-2');
  assert.equal((await complete(root, 'task-2')).ok, true);
  const again = await merge(root, 'task-2');
  assert.equal(again.failed, true);
  assert.equal(again.body.clash, 'task-1');
  assertClean(root, head);
  console.log('  ok a merged task whose own check breaks is named, again after a second completion');
}

{
  const root = makeProject('second');
  commitAll(root, 'base');
  setPlan(root, [
    makeTask('task-1', 'node check-1.mjs', { status: 'pending' }),
    makeTask('task-2', 'node check-2.mjs', { status: 'pending' }),
    makeTask('task-3', 'node check-3.mjs', { status: 'pending' }),
  ]);
  await finishTask(root, 'task-1', { 'one.txt': '1\n', 'check-1.mjs': EXIT_OK });
  await finishTask(root, 'task-2', { 'blocker.txt': 'stop\n', 'check-2.mjs': EXIT_OK });
  await finishTask(root, 'task-3', { 'check-3.mjs': failsWhen('blocker.txt') });
  assert.equal((await merge(root, 'task-1')).failed, false);
  assert.equal((await merge(root, 'task-2')).failed, false);
  const head = headOf(root);
  const res = await merge(root, 'task-3');
  assert.equal(res.failed, true);
  assert.equal(res.body.clash, 'task-2');
  assertClean(root, head);
  console.log('  ok with two merged tasks, the search names the second one');
}

{
  const root = makeProject('person');
  commitAll(root, 'base');
  setPlan(root, [makeTask('task-1', 'node check-1.mjs', { status: 'pending' })]);
  await finishTask(root, 'task-1', { 'check-1.mjs': failsWhen('blocker.txt') });
  write(root, 'blocker.txt', 'added by a person\n');
  commitAll(root, 'person change on main');
  const head = headOf(root);
  const res = await merge(root, 'task-1');
  assert.equal(res.body.clash, 'other changes on main');
  assert.match(res.body.error, /It clashes with other changes on main\./);
  assertClean(root, head);
  console.log('  ok a plain commit by a person is named as other changes on main');
}

{
  const root = makeProject('merged-main');
  commitAll(root, 'base');
  setPlan(root, [
    makeTask('task-1', 'node check-1.mjs', { status: 'pending' }),
    makeTask('task-2', 'node check-2.mjs', { status: 'pending' }),
  ]);
  const dir = await createWorktree(root, 'task-2');
  await finishTask(root, 'task-1', { 'one.txt': 'one\n', 'check-1.mjs': expectFile('one.txt', 'one\n') });
  assert.equal((await merge(root, 'task-1')).failed, false);
  git(dir, 'merge', '--no-edit', 'main');
  await start(root, 'task-2');
  write(dir, 'one.txt', 'two\n');
  write(dir, 'check-2.mjs', EXIT_OK);
  assert.equal((await complete(root, 'task-2')).ok, true);
  const res = await merge(root, 'task-2');
  assert.equal(res.failed, true);
  assert.equal(res.body.clash, 'task-1');
  console.log('  ok an agent that merged main before completing still gets the check of the merged task');
}

{
  const root = makeProject('project-check');
  writeConfig(root, { checks: { project: ['node project.mjs'] } });
  const both = "if (fs.existsSync('a.txt') && fs.existsSync('b.txt')) process.exit(1);\n";
  write(root, 'project.mjs', `import fs from 'node:fs';\n${both}`);
  commitAll(root, 'base');
  setPlan(root, [
    makeTask('task-1', 'node check-1.mjs', { status: 'pending' }),
    makeTask('task-2', 'node check-2.mjs', { status: 'pending' }),
  ]);
  const dir = await createWorktree(root, 'task-2');
  await finishTask(root, 'task-1', { 'a.txt': 'a\n', 'check-1.mjs': EXIT_OK });
  assert.equal((await merge(root, 'task-1')).failed, false);
  await start(root, 'task-2');
  write(dir, 'b.txt', 'b\n');
  write(dir, 'check-2.mjs', EXIT_OK);
  assert.equal((await complete(root, 'task-2')).ok, true);
  const res = await merge(root, 'task-2');
  assert.equal(res.failed, true);
  assert.equal(res.body.clash, 'task-1');
  assert.equal(res.body.command, 'node project.mjs');
  console.log('  ok a project check that fails only on the combination names the task that clashes');
}

console.log('Combined merge blame passed');
