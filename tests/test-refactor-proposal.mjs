// nativ refactor proposal: a hotspot becomes a pending task only once a person approves it.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { decidePlanChange, isRefusal, loadPlanChanges, proposePlanChange } from '../dist/core/plan-changes.js';
import { buildRefactorDraft } from '../dist/core/refactor-draft.js';
import { appendDigest } from '../dist/core/review-digest.js';
import { undoDigestEntry } from '../dist/core/review/undo.js';

const FILE = 'src/services/order.ts';
const facts = {
  path: FILE, module: 'orders', taskChanges: 4, lines: 412, baselined: { 'max-lines': 2 },
  findings: { high: 1, medium: 2, low: 0 },
};
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'nativ-refactor-'));
fs.mkdirSync(path.join(root, '.ai'));
fs.mkdirSync(path.join(root, 'src', 'services'), { recursive: true });
fs.writeFileSync(path.join(root, FILE), 'export const order = 1;\n');
const planFile = path.join(root, '.ai', 'master_plan.json');
const task = (id, extra = {}) => ({
  id, title: id, description: '', assignedSubagent: 'backend', dependencies: [], targetFiles: ['a.ts'],
  status: 'pending', verificationCommand: 'true', ...extra,
});
const writePlan = (milestoneStatus = 'in_progress', tasks = [task('task-1')]) => {
  const plan = {
    version: '1.0.0', projectName: 'd', lastUpdated: 'x', overallStatus: 'in_progress', activeMilestoneId: 'm1',
    milestones: [{ id: 'm1', name: 'M', status: milestoneStatus, tasks }],
  };
  fs.writeFileSync(planFile, JSON.stringify(plan));
};
const planTasks = () => JSON.parse(fs.readFileSync(planFile, 'utf8')).milestones[0].tasks;
const draftFor = (extra = {}) => {
  const built = buildRefactorDraft(root, { file: FILE, facts, verify: 'npm test', ...extra });
  assert.ok(!('error' in built), built.error);
  return built;
};

// The draft: title, numbers, must-stay-true lines, file list, verify command and module.
writePlan();
const built = draftFor({ files: ['src/services/order-types.ts'] });
assert.equal(built.draft.title, `Refactor ${FILE} without changing behaviour`);
assert.match(built.draft.description, /412 lines, changed by 4 completed tasks/);
assert.match(built.draft.description, /max-lines \(2\)/);
assert.match(built.draft.description, /no new baseline entries/);
assert.deepEqual(built.draft.targetFiles, [FILE, 'src/services/order-types.ts']);
assert.equal(built.draft.changeKind, 'internal');
assert.equal(built.draft.verificationCommand, 'npm test');
assert.deepEqual(built.draft.refactor, { file: FILE, module: 'orders' });

// Refusals: no verify command, no hotspot facts, and a file that does not exist.
const noVerify = buildRefactorDraft(root, { file: FILE, facts });
assert.match(noVerify.error, /No verification command/);
const notHotspot = buildRefactorDraft(root, { file: FILE, verify: 'npm test' });
assert.match(notHotspot.error, /not a hotspot/);
const gone = { ...facts, path: 'src/gone.ts' };
const missing = buildRefactorDraft(root, { file: 'src/gone.ts', facts: gone, verify: 'x' });
assert.match(missing.error, /src\/gone\.ts does not exist/);

// Propose: the plan does not change, and the record's taskId is the next free id.
const proposed = proposePlanChange(root, { taskId: '', addTask: built.draft, reason: built.reason });
assert.equal(proposed.status, 'proposed');
assert.equal(proposed.taskId, 'task-2');
assert.equal(planTasks().length, 1);

// A second proposal for the same file is a duplicate.
const duplicate = proposePlanChange(root, { taskId: '', addTask: draftFor().draft, reason: 'again' });
assert.ok(isRefusal(duplicate));
assert.match(duplicate.message, /already proposed/);

// Reject: the plan stays as it was.
const rejected = decidePlanChange(root, proposed.id, 'rejected', { by: 'Ann', via: 'cli' });
assert.equal(rejected.status, 'rejected');
assert.equal(planTasks().length, 1);

// Approve: one pending task joins the active milestone with the refactor set.
const next = proposePlanChange(root, { taskId: '', addTask: draftFor().draft, reason: built.reason });
assert.equal(next.taskId, 'task-2');
const approved = decidePlanChange(root, next.id, 'approved', { by: 'Ann', via: 'cli' });
assert.equal(approved.status, 'approved');
assert.equal(approved.effects.addedTaskId, 'task-2');
const added = planTasks().find((t) => t.id === 'task-2');
assert.equal(added.status, 'pending');
assert.deepEqual(added.refactor, { file: FILE, module: 'orders', changeId: next.id });
assert.deepEqual(added.targetFiles, [FILE]);

// Undo of the approval removes the added task and reopens the record.
const entry = appendDigest(root, {
  kind: 'plan_change', ref: next.id, taskId: 'task-2', decision: 'approved',
  decider: { kind: 'person', name: 'Ann', via: 'cli' }, summary: 'Approved refactor', undo: { before: {} },
}).value;
assert.equal(undoDigestEntry(root, entry.id, 'Ann').ok, true);
assert.equal(planTasks().some((t) => t.id === 'task-2'), false);
const reopened = loadPlanChanges(root).changes.find((c) => c.id === next.id);
assert.equal(reopened.status, 'proposed');

// A stop between the plan write and the stamp: the task is in the plan, the record is still proposed.
decidePlanChange(root, next.id, 'rejected', { by: 'Ann', via: 'cli' });
const crashedDraft = draftFor().draft;
writePlan();
const crashed = proposePlanChange(root, { taskId: '', addTask: crashedDraft, reason: built.reason });
const planAfterStop = JSON.parse(fs.readFileSync(planFile, 'utf8'));
planAfterStop.milestones[0].tasks.push({
  ...crashedDraft, id: 'task-2', status: 'pending', refactor: { ...crashedDraft.refactor, changeId: crashed.id },
});
fs.writeFileSync(planFile, JSON.stringify(planAfterStop));
const retried = decidePlanChange(root, crashed.id, 'approved', { by: 'Ann', via: 'cli' });
assert.equal(retried.status, 'approved');
assert.equal(retried.effects.addedTaskId, 'task-2');
assert.equal(planTasks().length, 2);
assert.equal(planTasks().filter((t) => t.id === 'task-2').length, 1);

// An id taken after the proposal: the added task gets the next free id and nothing is overwritten.
writePlan();
const pending = proposePlanChange(root, { taskId: '', addTask: draftFor().draft, reason: built.reason });
assert.equal(pending.taskId, 'task-2');
const takenPlan = JSON.parse(fs.readFileSync(planFile, 'utf8'));
takenPlan.milestones[0].tasks.push(task('task-2', { title: 'Someone else' }));
fs.writeFileSync(planFile, JSON.stringify(takenPlan));
const granted = decidePlanChange(root, pending.id, 'approved', { by: 'Ann', via: 'cli' });
assert.equal(granted.effects.addedTaskId, 'task-3');
assert.equal(planTasks().find((t) => t.id === 'task-2').title, 'Someone else');
assert.equal(planTasks().find((t) => t.id === 'task-3').refactor.changeId, pending.id);

// A file that does not exist is refused at proposal, before anything is recorded.
const countBefore = loadPlanChanges(root).changes.length;
const ghostDraft = { ...built.draft, refactor: { file: 'src/ghost.ts' }, targetFiles: ['src/ghost.ts'] };
const ghost = proposePlanChange(root, { taskId: '', reason: 'ghost', addTask: ghostDraft });
assert.match(ghost.message, /src\/ghost\.ts does not exist/);
assert.equal(loadPlanChanges(root).changes.length, countBefore);

// A completed plan takes no new task.
writePlan('completed', [task('task-1', { status: 'completed' })]);
const done = JSON.parse(fs.readFileSync(planFile, 'utf8'));
done.overallStatus = 'completed';
fs.writeFileSync(planFile, JSON.stringify(done));
const finished = proposePlanChange(root, { taskId: '', addTask: draftFor().draft, reason: 'late' });
assert.match(finished.message, /completed/);

fs.rmSync(root, { recursive: true, force: true });
console.log('refactor proposal: ok');
