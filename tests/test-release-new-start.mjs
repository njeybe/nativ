import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { startTask } from '../dist/app/task-start.js';
import { checkTaskChange, checkTaskScope } from '../dist/app/task-change-check.js';
import { taskChanges } from '../dist/core/activity/git-changes.js';
import { proposePlanChange, decidePlanChange, isRefusal } from '../dist/core/plan-changes.js';
import { ledgerBaseline, loadLedger } from '../dist/core/task-ledger.js';
import { CircuitBreaker } from '../dist/governor/circuit-breaker.js';
import { TestIntegrityGuard } from '../dist/governor/test-integrity.js';
import { resolveState, worktreeDirFor } from '../dist/modules/state/index.js';

console.log('--- Approved release gives a blocked task a new start point ---');
const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nativ-relnew-'));
const write = (file, text) => fs.writeFileSync(path.join(dir, file), text);
const read = (file) => fs.readFileSync(path.join(dir, file), 'utf8');
const setPlanStatus = (taskId, status) => {
  const file = path.join(dir, '.ai', 'master_plan.json');
  const plan = JSON.parse(fs.readFileSync(file, 'utf8'));
  plan.milestones[0].tasks.find((t) => t.id === taskId).status = status;
  fs.writeFileSync(file, JSON.stringify(plan));
};
const deps = { planCheck: () => null, queueOwnsLoop: () => false };
const start = async (taskId) => {
  const result = await startTask({ taskId, root: dir, skipPlanCheck: true }, deps);
  assert.equal(result.ok, true, JSON.stringify(result));
};
const task = (id, targetFiles) => ({
  id, title: id, description: '', assignedSubagent: 'backend', dependencies: [], targetFiles,
  status: 'pending', verificationCommand: 'true',
});

try {
  fs.mkdirSync(path.join(dir, '.ai'));
  fs.mkdirSync(path.join(dir, 'src'));
  fs.mkdirSync(path.join(dir, 'tests'));
  git(dir, 'init', '-q');
  git(dir, 'config', 'user.email', 't@example.com');
  git(dir, 'config', 'user.name', 'T');
  git(dir, 'config', 'commit.gpgsign', 'false');
  fs.appendFileSync(path.join(dir, '.git', 'info', 'exclude'), '.ai/\n.worktrees/\n');
  for (const file of ['src/a.txt', 'src/c.txt', 'b.txt', 'tests/test-keep.mjs']) write(file, 'v0\n');
  git(dir, 'add', '-A');
  git(dir, 'commit', '-qm', 'init');
  const firstHead = git(dir, 'rev-parse', 'HEAD');

  const plan = {
    version: '1.0.0', projectName: 'rn', lastUpdated: new Date().toISOString(),
    overallStatus: 'pending', activeMilestoneId: 'm1',
    milestones: [{
      id: 'm1', name: 'One', status: 'pending',
      tasks: [
        task('t-1', ['src/a.txt', 'src/c.txt', 'tests/']), task('t-2', ['b.txt']),
        task('t-3', ['src/e.txt']), task('t-4', ['src/d.txt']),
      ],
    }],
  };
  fs.writeFileSync(path.join(dir, '.ai', 'master_plan.json'), JSON.stringify(plan));

  // The pre-start edit to c.txt is not this task's work; the first snapshot keeps it.
  write('src/c.txt', 'before\n');
  await start('t-1');
  const firstSnapshot = CircuitBreaker.getStartSnapshot(dir, 't-1');
  assert.deepEqual(Object.keys(firstSnapshot), ['src/c.txt']);
  assert.equal(CircuitBreaker.getBaseline(dir, 't-1'), firstHead);

  // The task's own edits, then the block.
  write('src/a.txt', 'mine-a\n');
  write('src/c.txt', 'mine-c\n');
  fs.rmSync(path.join(dir, 'tests', 'test-keep.mjs'));
  setPlanStatus('t-1', 'blocked');

  const change = proposePlanChange(dir, { taskId: 't-1', release: true, reason: 'retry after block' });
  assert.ok(!isRefusal(change), JSON.stringify(change));
  const approved = decidePlanChange(dir, change.id, 'approved', { via: 'cli' });
  assert.equal(approved.status, 'approved', JSON.stringify(approved));
  assert.equal(loadLedger(dir)['t-1'].freshStart, true);

  // Another task's commit lands before the restart.
  write('b.txt', 'other\n');
  git(dir, 'add', 'b.txt');
  git(dir, 'commit', '-qm', 'other task');
  const restartHead = git(dir, 'rev-parse', 'HEAD');

  await start('t-1');
  const entry = loadLedger(dir)['t-1'];
  assert.equal(entry.scopeBaseRef, restartHead);
  assert.equal(entry.freshStart, undefined);
  assert.deepEqual(entry.startSnapshot, {}, 'own unfinished work left out of the new snapshot');
  assert.equal(CircuitBreaker.getBaseline(dir, 't-1'), firstHead, 'test-integrity keeps the first start');
  assert.equal(ledgerBaseline(dir, 't-1'), restartHead);

  // Unfinished work from before the block still counts; the other commit does not.
  const files = (await taskChanges(dir, 't-1')).files.map((f) => f.path);
  assert.ok(files.includes('src/a.txt'), files.join(', '));
  assert.ok(files.includes('src/c.txt'), files.join(', '));
  assert.ok(!files.includes('b.txt'), 'other commit counted as this task change');
  assert.equal(await checkTaskChange(dir, task('t-1', ['src/a.txt', 'src/c.txt', 'tests/']), dir), null);
  console.log('  ok unfinished work counts, other commit does not');

  // A test file deleted before the block is still reported after the release.
  const integrity = TestIntegrityGuard.evaluate(dir, 't-1');
  assert.ok(
    integrity.findings.some((f) => f.rule === 'TEST_SUITE_DELETED' && f.path === 'tests/test-keep.mjs'),
    JSON.stringify(integrity.findings),
  );
  console.log('  ok deleted test file still reported');

  // Re-applying the pre-start edit to c.txt counts as a change now.
  git(dir, 'checkout', '--', 'src/a.txt');
  write('src/c.txt', 'before\n');
  const reapplied = (await taskChanges(dir, 't-1')).files.map((f) => f.path);
  assert.ok(reapplied.includes('src/c.txt'), 're-applied edit counted as no change');
  console.log('  ok re-applied edit that matches the first snapshot counts');

  // Nothing left to count: the no-change check refuses.
  git(dir, 'checkout', '--', 'src/c.txt', 'tests/test-keep.mjs');
  const idle = await checkTaskChange(dir, task('t-1', ['src/a.txt', 'src/c.txt', 'tests/']), dir);
  assert.equal(idle?.code, 'no_change');
  const scope = await checkTaskScope(dir, task('t-1', ['src/a.txt', 'src/c.txt', 'tests/']), dir);
  assert.equal(scope, null);
  console.log('  ok a clean task is still refused as no change');

  // Completion clears every start-point field.
  CircuitBreaker.clearBaseline(dir, 't-1');
  const cleared = loadLedger(dir)['t-1'];
  for (const key of ['baselineRef', 'startSnapshot', 'scopeBaseRef', 'freshStart']) {
    assert.equal(cleared[key], undefined, key);
  }
  console.log('  ok completion clears the start points');

  // A plain restart without a release keeps the first commit and snapshot.
  write('b.txt', 'mine-b\n');
  await start('t-2');
  const firstT2 = loadLedger(dir)['t-2'];
  setPlanStatus('t-2', 'pending');
  write('b.txt', 'again\n');
  git(dir, 'commit', '-qam', 'move head');
  await start('t-2');
  const restarted = loadLedger(dir)['t-2'];
  assert.equal(restarted.baselineRef, firstT2.baselineRef);
  assert.deepEqual(restarted.startSnapshot, firstT2.startSnapshot);
  assert.equal(restarted.scopeBaseRef, undefined);
  console.log('  ok a plain restart keeps the first start point');

  // A target file dirty before the first start and unchanged at the restart stays in the new snapshot.
  write('src/d.txt', 'dirty\n');
  await start('t-4');
  assert.deepEqual(Object.keys(CircuitBreaker.getStartSnapshot(dir, 't-4')), ['src/d.txt']);
  setPlanStatus('t-4', 'blocked');
  const releaseT4 = proposePlanChange(dir, { taskId: 't-4', release: true, reason: 'retry after block' });
  assert.ok(!isRefusal(releaseT4), JSON.stringify(releaseT4));
  decidePlanChange(dir, releaseT4.id, 'approved', { via: 'cli' });
  await start('t-4');
  assert.deepEqual(Object.keys(CircuitBreaker.getStartSnapshot(dir, 't-4')), ['src/d.txt']);
  const t4Changes = (await taskChanges(dir, 't-4')).files.map((f) => f.path);
  assert.ok(!t4Changes.includes('src/d.txt'), t4Changes.join(', '));
  const t4Idle = await checkTaskChange(dir, task('t-4', ['src/d.txt']), dir);
  assert.equal(t4Idle?.code, 'no_change');
  console.log('  ok unchanged target file stays in the new snapshot and is not counted');

  // A restart in a worktree after an approved release uses up the fresh start and sets scopeBaseRef.
  await start('t-3');
  setPlanStatus('t-3', 'blocked');
  const releaseT3 = proposePlanChange(dir, { taskId: 't-3', release: true, reason: 'retry in worktree' });
  assert.ok(!isRefusal(releaseT3), JSON.stringify(releaseT3));
  decidePlanChange(dir, releaseT3.id, 'approved', { via: 'cli' });
  assert.equal(loadLedger(dir)['t-3'].freshStart, true);
  git(dir, 'worktree', 'add', '-q', '-b', 'agent/t-3', worktreeDirFor(resolveState(dir), 't-3'));
  const worktreeHead = git(dir, 'rev-parse', 'HEAD');
  await start('t-3');
  const inWorktree = loadLedger(dir)['t-3'];
  assert.equal(inWorktree.freshStart, undefined, 'worktree restart kept the fresh start');
  assert.equal(inWorktree.scopeBaseRef, worktreeHead);
  setPlanStatus('t-3', 'pending');
  await start('t-3');
  const laterT3 = loadLedger(dir)['t-3'];
  assert.equal(laterT3.scopeBaseRef, worktreeHead, 'plain restart dropped the scope start');
  assert.equal(laterT3.freshStart, undefined);
  console.log('  ok worktree restart uses up the fresh start and a later plain restart keeps it');
} finally {
  fs.rmSync(dir, { recursive: true, force: true });
}
console.log('Release new start tests passed');
