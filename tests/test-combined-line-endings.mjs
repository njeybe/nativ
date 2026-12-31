import './helpers/test-home.mjs';
import assert from 'node:assert/strict';
import {
  EXIT_OK, commitAll, finishTask, git, makeProject, makeTask, merge, setPlan, write,
} from './helpers/merge-fixture.mjs';

console.log('--- Combined checkout keeps the line endings of the repository ---');

// A check that passes only while the file holds exactly these bytes, so CRLF line endings fail it.
const exactBytes = (file, text) => [
  "import fs from 'node:fs';",
  `const bytes = fs.readFileSync(${JSON.stringify(file)});`,
  `if (!bytes.equals(Buffer.from(${JSON.stringify(text)}))) process.exit(1);`,
  '',
].join('\n');
// A check that passes only while the file holds no carriage return.
const noCarriageReturn = (file) => [
  "import fs from 'node:fs';",
  `if (fs.readFileSync(${JSON.stringify(file)}).includes('\\r')) process.exit(1);`,
  '',
].join('\n');

{
  // The first task adds a text file checked byte for byte; the second task is harmless.
  const root = makeProject('line-endings-bytes');
  git(root, 'config', 'core.autocrlf', 'true');
  commitAll(root, 'base');
  setPlan(root, [
    makeTask('task-1', 'node check-1.mjs', { status: 'pending' }),
    makeTask('task-2', 'node check-2.mjs', { status: 'pending' }),
  ]);
  await finishTask(root, 'task-1', {
    'notes.txt': 'one\ntwo\n',
    'check-1.mjs': exactBytes('notes.txt', 'one\ntwo\n'),
  });
  await finishTask(root, 'task-2', { 'other.txt': 'harmless\n', 'check-2.mjs': EXIT_OK });
  assert.equal((await merge(root, 'task-1')).failed, false);
  assert.equal(git(root, 'status', '--porcelain'), '');
  assert.equal((await merge(root, 'task-2')).failed, false);
  assert.equal(git(root, 'status', '--porcelain'), '');
  console.log('  ok a text file checked byte for byte merges with LF, and the next merge passes');
}

{
  // Both tasks change another line of one file; the check reads the merged file.
  const root = makeProject('line-endings-merged');
  git(root, 'config', 'core.autocrlf', 'true');
  write(root, 'shared.txt', 'top\nmiddle\nbottom\n');
  commitAll(root, 'base');
  setPlan(root, [
    makeTask('task-1', 'node check-1.mjs', { status: 'pending' }),
    makeTask('task-2', 'node check-2.mjs', { status: 'pending' }),
  ]);
  await finishTask(root, 'task-1', {
    'shared.txt': 'TOP\nmiddle\nbottom\n',
    'check-1.mjs': EXIT_OK,
  });
  await finishTask(root, 'task-2', {
    'shared.txt': 'top\nmiddle\nBOTTOM\n',
    'check-2.mjs': noCarriageReturn('shared.txt'),
  });
  assert.equal((await merge(root, 'task-1')).failed, false);
  assert.equal(git(root, 'status', '--porcelain'), '');
  assert.equal((await merge(root, 'task-2')).failed, false);
  assert.equal(git(root, 'status', '--porcelain'), '');
  assert.equal(git(root, 'show', 'HEAD:shared.txt'), 'TOP\nmiddle\nBOTTOM');
  console.log('  ok a file both tasks changed in different lines merges and keeps LF');
}

console.log('Combined line endings passed');
