import { testHome } from './helpers/test-home.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { addMerge, loadMerges, mergedSince, mergesPath } from '../dist/modules/gate/index.js';
import { saveWorktreeStart, worktreeStart } from '../dist/core/worktree-merge.js';
import { worktreeCreate, worktreeRemove } from '../dist/runner/worktree-actions.js';

console.log('--- Merge records and worktree start commits ---');

const ZERO = '0'.repeat(40);
const UNKNOWN = '0123456789abcdef0123456789abcdef01234567';
const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();

function makeRepo(name) {
  const repo = fs.mkdtempSync(path.join(testHome, `${name}-`));
  git(repo, 'init', '-q');
  git(repo, 'symbolic-ref', 'HEAD', 'refs/heads/main');
  git(repo, 'config', 'user.name', 'Test Runner');
  git(repo, 'config', 'user.email', 'test@nativ.dev');
  git(repo, 'config', 'commit.gpgsign', 'false');
  return repo;
}

// Makes an empty commit in dir and returns its full id.
function commit(dir, message) {
  git(dir, 'commit', '-q', '--allow-empty', '-m', message);
  return git(dir, 'rev-parse', 'HEAD');
}

function mergeRecord(taskId, commitId, extra = {}) {
  return {
    at: '2026-12-30T00:00:00.000Z',
    taskId,
    branch: `agent/task-${taskId}`,
    base: ZERO,
    target: ZERO,
    commit: commitId,
    outcome: 'merged',
    command: 'npm test',
    ...extra,
  };
}

const empty = makeRepo('merges-empty');
assert.deepEqual(loadMerges(empty), []);
console.log('  ok a project with no merge records reads an empty list');

const round = makeRepo('merges-round');
const first = mergeRecord('task-1', commit(round, 'first'));
addMerge(round, first);
const second = mergeRecord('task-2', commit(round, 'second'), { outcome: 'clash', clash: 'task-1' });
addMerge(round, second);
assert.deepEqual(loadMerges(round), [first, second]);
assert.equal(JSON.parse(fs.readFileSync(mergesPath(round), 'utf8')).v, 1);
console.log('  ok records are read back in the order they were written, in a version 1 file');

const capped = makeRepo('merges-cap');
for (let n = 1; n <= 501; n++) addMerge(capped, mergeRecord(`task-${n}`, ZERO));
const kept = loadMerges(capped);
assert.equal(kept.length, 500);
assert.equal(kept[0].taskId, 'task-2');
assert.equal(kept.at(-1).taskId, 'task-501');
console.log('  ok only the newest 500 records are kept');

const broken = makeRepo('merges-broken');
const brokenFile = mergesPath(broken);
const namesFile = (err) => err.message.includes(brokenFile) && /fix or delete/.test(err.message);
fs.mkdirSync(path.dirname(brokenFile), { recursive: true });
fs.writeFileSync(brokenFile, '{ "v": 1, "merges": [');
assert.throws(() => loadMerges(broken), namesFile);
fs.writeFileSync(brokenFile, '{ "v": 1 }');
assert.throws(() => loadMerges(broken), namesFile);
assert.throws(() => addMerge(broken, mergeRecord('task-1', ZERO)), namesFile);
assert.equal(fs.readFileSync(brokenFile, 'utf8'), '{ "v": 1 }');
console.log('  ok a broken merges file throws naming the file and is never overwritten');

// root <- base <- merged <- target on main; unmerged only exists on a side branch.
const history = makeRepo('merges-since');
const root = commit(history, 'root');
const base = commit(history, 'base');
const merged = commit(history, 'merged work');
git(history, 'checkout', '-q', '-b', 'side', base);
const unmerged = commit(history, 'side work');
git(history, 'checkout', '-q', 'main');
const target = commit(history, 'later');
const records = [
  mergeRecord('task-old', root),
  mergeRecord('task-b', merged),
  mergeRecord('task-side', unmerged),
  mergeRecord('task-clash', target, { outcome: 'clash', clash: 'task-b' }),
  mergeRecord('task-unknown', UNKNOWN),
  mergeRecord('task-f', target),
  mergeRecord('task-b', target),
];
records.forEach((record) => addMerge(history, record));
assert.deepEqual(mergedSince(history, base, target), [records[5], records[6]]);
console.log('  ok mergedSince leaves out old, unmerged, clash and unknown records, one per task, in order');
assert.throws(() => mergedSince(history, UNKNOWN, target), /git rev-list/);
console.log('  ok mergedSince throws when the base commit is unknown, instead of returning none');

const wt = makeRepo('merges-worktree');
const start = commit(wt, 'start');
const branch = 'agent/task-task-42';
const created = await worktreeCreate('task-42', wt, { json: true });
assert.equal(created.result.success, true, JSON.stringify(created.lines));
assert.equal(worktreeStart(wt, branch), start);
const dir = created.result.worktreeDir;
commit(dir, 'agent work');
assert.equal(worktreeStart(wt, branch), start);
commit(wt, 'main moves on');
git(dir, 'merge', '--no-edit', 'main');
assert.equal(worktreeStart(wt, branch), start);
console.log('  ok creating a worktree stores its start commit, and it stays after commits and merge main');

git(wt, 'worktree', 'remove', '--force', dir);
const again = await worktreeCreate('task-42', wt, { json: true });
assert.equal(again.result.success, true, JSON.stringify(again.lines));
assert.equal(worktreeStart(wt, branch), start);
console.log('  ok a worktree made again on an existing branch keeps the start commit');

const removed = await worktreeRemove('task-42', wt, { json: true });
assert.equal(removed.result.success, true, JSON.stringify(removed.lines));
assert.equal(worktreeStart(wt, branch), null);
console.log('  ok removing the worktree removes its start commit with the branch');

saveWorktreeStart(wt, 'agent/task-7', start);
assert.equal(worktreeStart(wt, 'agent/task-7'), start);
assert.equal(worktreeStart(wt, 'agent/never-saved'), null);
assert.throws(() => saveWorktreeStart(wt, 'agent/no-such-branch'), /revision/);
console.log('  ok saveWorktreeStart stores a given commit and throws git text for an unknown branch');

console.log('Merge records and worktree start commits passed');
