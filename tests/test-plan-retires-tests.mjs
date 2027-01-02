// retiresTests in plan changes: apply, refusals, normalizing, undo.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { editPlanDirect, isRefusal, proposePlanChange, checkPlanChange } from '../dist/core/plan-changes.js';
import { listDigest } from '../dist/core/review-digest.js';
import { undoDigestEntry } from '../dist/core/review/undo.js';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'nativ-retires-'));
fs.mkdirSync(path.join(root, '.ai'));
const planFile = path.join(root, '.ai', 'master_plan.json');
const task = (id, extra = {}) => ({
  id, title: id, description: '', assignedSubagent: 'backend', dependencies: [], targetFiles: ['a.ts'],
  status: 'pending', verificationCommand: 'true', ...extra,
});
const tasks = () => JSON.parse(fs.readFileSync(planFile, 'utf8')).milestones[0].tasks;
const byId = (id) => tasks().find((t) => t.id === id);
fs.writeFileSync(planFile, JSON.stringify({
  version: '1.0.0', projectName: 'd', lastUpdated: 'x', overallStatus: 'in_progress', activeMilestoneId: 'm1',
  milestones: [{ id: 'm1', name: 'M', status: 'in_progress', tasks: [
    task('p', { retiresTests: ['tests/old.mjs'] }), task('n'), task('b', { status: 'blocked' }),
    task('w', { status: 'in_progress', claimedBy: 'other' }), task('c', { status: 'completed' }),
    task('d', { status: 'dropped' }),
  ] }],
}));
const savedAgent = process.env.NATIV_AGENT_ID;
const savedRun = process.env.NATIV_RUN_ID;
try {
  delete process.env.NATIV_RUN_ID;
  process.env.NATIV_AGENT_ID = 'me';
  const edit = (taskId, retiresTests) => editPlanDirect(root, { taskId, retiresTests, reason: 'why' });
  const latest = () => listDigest(root, {}).value.entries[0];

  const set = edit('p', ['tests\\new.mjs', 'tests/new.mjs']);
  assert.equal(isRefusal(set), false);
  assert.deepEqual(byId('p').retiresTests, ['tests/new.mjs']);
  assert.equal(undoDigestEntry(root, latest().id, 'Ann').ok, true);
  assert.deepEqual(byId('p').retiresTests, ['tests/old.mjs']);

  assert.equal(isRefusal(edit('n', ['tests/a.mjs'])), false);
  assert.equal(undoDigestEntry(root, latest().id, 'Ann').ok, true);
  assert.equal('retiresTests' in byId('n'), false);

  assert.equal(isRefusal(edit('p', [])), false);
  assert.equal('retiresTests' in byId('p'), false);
  assert.equal(undoDigestEntry(root, latest().id, 'Ann').ok, true);
  assert.deepEqual(byId('p').retiresTests, ['tests/old.mjs']);

  assert.equal(isRefusal(edit('b', ['tests/b.mjs'])), false);
  const plan = JSON.parse(fs.readFileSync(planFile, 'utf8'));
  assert.equal(typeof checkPlanChange(plan, 'w', { retiresTests: ['tests/w.mjs'] }), 'object');
  const proposed = proposePlanChange(root, { taskId: 'w', retiresTests: ['tests/w.mjs'], reason: 'r' });
  assert.equal(isRefusal(proposed), false);

  for (const id of ['c', 'd']) assert.match(edit(id, ['tests/x.mjs']).message, /no longer change/);
  const refused = [
    ['src/x.ts', /not a test file nativ recognises/], ['tests/', /not a test file nativ recognises/],
    ['src/snapshot-helper.ts', /not a test file nativ recognises/],
    ['../tests/x.mjs', /inside the project/], ['tests/../src/x.ts', /inside the project/],
    ['/tests/x.mjs', /inside the project/], ['C:/tests/x.mjs', /inside the project/],
  ];
  for (const [bad, reason] of refused) {
    const { message } = edit('n', [bad]);
    assert.match(message, reason, bad);
    assert.ok(message.startsWith(`${bad} cannot be retired`), bad);
  }
  assert.equal('retiresTests' in byId('n'), false);
  // Any recognised test layout can be retired, beside its source too.
  const layouts = [
    'test/a.mjs', 'spec/b_spec.rb', '__tests__/c.js', 'src/test/java/DTest.java', 'src/e.test.ts',
    'pkg/test_f.py',
  ];
  assert.deepEqual(checkPlanChange(plan, 'n', { retiresTests: layouts }), { rewired: [] });
  // A stored snapshot, golden or approved file can be named in a planned removal, and is kept.
  const stored = ['src/__snapshots__/app.ts.snap', 'src/x.golden', 'src/login.approved.txt'];
  assert.deepEqual(checkPlanChange(plan, 'n', { retiresTests: stored }), { rewired: [] });
  assert.equal(isRefusal(edit('n', stored)), false);
  assert.deepEqual(byId('n').retiresTests, stored);
  assert.match(edit('zz', ['tests/x.mjs']).message, /No task|claimed|plan/);
  const mixed = checkPlanChange(plan, 'w', { retiresTests: ['tests/w.mjs'], verifyTimeoutMs: 5000 });
  assert.match(mixed, /in progress/);
  console.log('plan retiresTests ok');
} finally {
  if (savedAgent === undefined) delete process.env.NATIV_AGENT_ID;
  else process.env.NATIV_AGENT_ID = savedAgent;
  if (savedRun !== undefined) process.env.NATIV_RUN_ID = savedRun;
  fs.rmSync(root, { recursive: true, force: true });
}
