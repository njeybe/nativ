import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { runPlanPropose, runPlanEdit } from '../dist/commands/plan.js';
import { runTaskAdd } from '../dist/commands/task/task-add.js';
import { listPlanChanges, proposePlanChange, changeContent } from '../dist/core/plan-changes.js';
import { settle } from '../dist/core/review/review-apply.js';
import { TestIntegrityGuard } from '../dist/governor/test-integrity.js';

console.log('--- Starting Plan Command retiresTests Tests ---');

const task = (id) => ({
  id, title: id, description: '', assignedSubagent: 'backend', dependencies: [], targetFiles: [],
  status: 'pending', verificationCommand: 'true',
});

function makeProject() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nativ-plan-retires-'));
  fs.mkdirSync(path.join(dir, '.ai'), { recursive: true });
  const plan = {
    version: '1.0.0', projectName: 'p', status: 'in_progress', activeMilestoneId: 'm1',
    milestones: [{ id: 'm1', name: 'm', status: 'in_progress', tasks: [task('task-1'), task('task-2')] }],
  };
  fs.writeFileSync(path.join(dir, '.ai', 'master_plan.json'), JSON.stringify(plan, null, 2));
  return dir;
}

const planTask = (dir, id) => JSON.parse(fs.readFileSync(path.join(dir, '.ai', 'master_plan.json'), 'utf8'))
  .milestones[0].tasks.find((t) => t.id === id);

async function capture(fn) {
  const out = [];
  const err = [];
  const [log, error] = [console.log, console.error];
  console.log = (...a) => out.push(a.join(' '));
  console.error = (...a) => err.push(a.join(' '));
  process.exitCode = 0;
  try {
    await fn();
  } finally {
    console.log = log;
    console.error = error;
  }
  const code = process.exitCode;
  process.exitCode = 0;
  return { out: out.join('\n'), err: err.join('\n'), code };
}

const dir = makeProject();

// propose: stored as a proposal, plan untouched
let r = await capture(() => runPlanPropose('task-1', dir, {
  reason: 'old suite goes away', retiresTests: 'tests/a.mjs, tests/b.mjs', by: 'worker', json: true,
}));
assert.equal(r.code, 0, r.err);
assert.deepEqual(JSON.parse(r.out).change.retiresTests, ['tests/a.mjs', 'tests/b.mjs']);
assert.equal(planTask(dir, 'task-1').retiresTests, undefined);

// propose: --drop excludes it
r = await capture(() => runPlanPropose('task-2', dir, {
  reason: 'gone', drop: true, retiresTests: 'tests/a.mjs', by: 'worker',
}));
assert.equal(r.code, 1);
assert.match(r.err, /excludes every other/);

// edit: applied now
r = await capture(() => runPlanEdit('task-1', dir, {
  reason: 'retire', retiresTests: 'tests/a.mjs', json: true,
}));
assert.equal(r.code, 0, r.err);
assert.deepEqual(JSON.parse(r.out).change.retiresTests, ['tests/a.mjs']);
assert.deepEqual(planTask(dir, 'task-1').retiresTests, ['tests/a.mjs']);

// edit: empty value clears
r = await capture(() => runPlanEdit('task-1', dir, { reason: 'clear', retiresTests: '', json: true }));
assert.equal(r.code, 0, r.err);
assert.equal(planTask(dir, 'task-1').retiresTests, undefined);

// edit: a path that is no test file is refused, and the message names it
r = await capture(() => runPlanEdit('task-1', dir, { reason: 'bad', retiresTests: 'src/x.ts' }));
assert.equal(r.code, 1);
assert.match(r.err, /src\/x\.ts cannot be retired: it is not a test file/);

// edit: a test in any recognised layout is applied
r = await capture(() => runPlanEdit('task-1', dir, {
  reason: 'layout', retiresTests: 'spec/a_spec.rb', json: true,
}));
assert.equal(r.code, 0, r.err);
assert.deepEqual(planTask(dir, 'task-1').retiresTests, ['spec/a_spec.rb']);

// task add --retires-tests: a proposal, never a direct write
const planOf = (d) => JSON.parse(fs.readFileSync(path.join(d, '.ai', 'master_plan.json'), 'utf8'));
const allTasks = (d) => planOf(d).milestones.flatMap((m) => m.tasks);
const added = async (d, title, opts) => capture(() => runTaskAdd(title, d, { json: true, ...opts }));
process.env.NATIV_AGENT_ID = 'worker-test';
delete process.env.NATIV_RUN_ID;

const addDir = makeProject();
r = await added(addDir, 'retire it', { retiresTests: 'tests/a.mjs, tests\\b.mjs' });
assert.equal(r.code, 0, r.err);
let json = JSON.parse(r.out);
for (const key of ['task', 'milestoneId', 'milestoneName', 'createdMilestone', 'reopenedMilestone']) {
  assert.ok(key in json, key);
}
assert.equal(json.task.retiresTests, undefined);
assert.equal(allTasks(addDir).find((t) => t.id === json.task.id).retiresTests, undefined);
const pending = listPlanChanges(addDir, { status: 'proposed' });
assert.equal(pending.length, 1);
assert.equal(json.retires.proposalId, pending[0].id);
assert.deepEqual(pending[0].change.retiresTests, ['tests/a.mjs', 'tests/b.mjs']);
assert.equal(pending[0].taskId, json.task.id);
assert.match(json.retires.note, /blocked until the proposal is approved/);

// human output names the proposal
r = await capture(() => runTaskAdd('again', addDir, { retiresTests: 'tests/c.mjs' }));
assert.match(r.out, /proposal pc-02/);
assert.match(r.out, /blocked until/);

// a bad path adds no task and no proposal
for (const bad of ['src/x.ts', 'tests/../src/x.ts', 'tests/a.mjs,../x.mjs', 'tests/sub/../../x']) {
  const before = JSON.stringify(planOf(addDir));
  r = await added(addDir, 'bad', { retiresTests: bad });
  assert.equal(r.code, 1, bad);
  assert.equal(JSON.parse(r.out).error.code, 'INVALID_RETIRES_TESTS');
  assert.equal(JSON.stringify(planOf(addDir)), before, bad);
  assert.equal(listPlanChanges(addDir).length, 2, bad);
}

// without the option nothing changes
r = await added(addDir, 'plain', {});
assert.equal(r.code, 0, r.err);
json = JSON.parse(r.out);
assert.equal('retires' in json, false);
assert.equal(listPlanChanges(addDir).length, 2);

// a refused proposal keeps the task without the list and says so
const crowded = makeProject();
fs.writeFileSync(path.join(crowded, '.ai', 'plan_changes.json'), JSON.stringify({
  version: '1.0.0',
  changes: Array.from({ length: 50 }, (_, i) => ({
    id: `pc-${String(i + 1).padStart(2, '0')}`, status: 'proposed', taskId: 'task-1',
    change: { notes: `n${i}` }, reason: 'r', createdAt: 'x',
  })),
}));
r = await added(crowded, 'refused', { retiresTests: 'tests/a.mjs' });
assert.equal(r.code, 0, r.err);
json = JSON.parse(r.out);
assert.match(json.retires.refusal, /already wait/);
assert.equal(json.retires.proposalId, undefined);
assert.equal(allTasks(crowded).find((t) => t.id === json.task.id).retiresTests, undefined);
assert.equal(listPlanChanges(crowded, { status: 'proposed' }).length, 50);

// task add takes the same layouts, and the proposal names every path
const layoutDir = makeProject();
r = await added(layoutDir, 'layouts', { retiresTests: 'test/a.mjs, src/e.test.ts' });
assert.equal(r.code, 0, r.err);
assert.deepEqual(listPlanChanges(layoutDir, { status: 'proposed' })[0].change.retiresTests, [
  'test/a.mjs', 'src/e.test.ts',
]);

// whole chain in a git repo: blocked before approval, passes after
const git = (cwd, ...a) => assert.equal(spawnSync('git', a, { cwd, encoding: 'utf8' }).status, 0, a.join(' '));
const repo = makeProject();
git(repo, 'init', '-q');
git(repo, 'config', 'user.email', 't@example.com');
git(repo, 'config', 'user.name', 'T');
fs.mkdirSync(path.join(repo, 'tests'));
fs.writeFileSync(path.join(repo, 'tests', 'test-old.mjs'), "test('a', () => { assert(1); assert(2); });\n");
git(repo, 'add', 'tests');
git(repo, 'commit', '-q', '-m', 'base');
r = await added(repo, 'retire old', { retiresTests: 'tests/test-old.mjs' });
const newId = JSON.parse(r.out).task.id;
fs.rmSync(path.join(repo, 'tests', 'test-old.mjs'));
let report = TestIntegrityGuard.evaluate(repo, newId);
assert.equal(report.approved, false, 'deleting before approval is refused');
const rec = listPlanChanges(repo, { status: 'proposed' })[0];
const ctx = { root: repo, plan: planOf(repo), deps: { log: () => {}, complete: async () => { throw new Error('unused'); } }, out: [] };
const decider = { kind: 'person', via: 'cli', name: 'Ann' };
const outcome = settle(ctx, { kind: 'plan_change', record: rec }, true, decider, changeContent(rec));
assert.equal(outcome.result, 'approved', outcome.reason);
assert.deepEqual(allTasks(repo).find((t) => t.id === newId).retiresTests, ['tests/test-old.mjs']);
assert.equal(TestIntegrityGuard.evaluate(repo, newId).approved, true, 'passes after approval');

for (const d of [addDir, crowded, repo, layoutDir]) fs.rmSync(d, { recursive: true, force: true });

fs.rmSync(dir, { recursive: true, force: true });
console.log('--- Plan Command retiresTests Tests Passed ---');
