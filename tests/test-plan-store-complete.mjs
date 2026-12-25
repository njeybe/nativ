import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import { planStore } from '../dist/modules/plan/index.js';

const task = (id, extra = {}) => ({
  id, title: id, description: '', assignedSubagent: 'backend', dependencies: [],
  targetFiles: [], status: 'pending', verificationCommand: 'true', ...extra,
});
const question = { id: 'q1', question: 'Which table?', askedAt: '', askedBy: 'w1' };

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'plan-store-complete-'));
fs.mkdirSync(path.join(root, '.ai'));
const plan = {
  version: '1', projectName: 'p', lastUpdated: '', overallStatus: 'pending', activeMilestoneId: 'm1',
  milestones: [{
    id: 'm1', name: 'one', status: 'pending',
    tasks: [task('t1'), task('t2', { pendingQuestion: question })],
  }],
};
fs.writeFileSync(path.join(root, '.ai', 'master_plan.json'), JSON.stringify(plan));

const before = Date.now();
const r = await planStore.complete(root, 't1', 'done');
assert.ok(r.ok);
const saved = JSON.parse(fs.readFileSync(planStore.planStorePath(root), 'utf8'));
const t = saved.milestones[0].tasks[0];
assert.equal(t.status, 'completed');
assert.match(t.completedAt, /^\d{4}-\d\d-\d\dT[\d:.]+Z$/);
assert.ok(Date.parse(t.completedAt) >= before - 1000);

// A task completed with an open question loses the question.
const asked = await planStore.complete(root, 't2');
assert.ok(asked.ok);
const savedAsked = JSON.parse(fs.readFileSync(planStore.planStorePath(root), 'utf8'));
const t2 = savedAsked.milestones[0].tasks[1];
assert.equal(t2.status, 'completed');
assert.equal(t2.pendingQuestion, undefined);

// Paths that set status completed: plan-store complete and src/app/task-complete.ts.
const app = fs.readFileSync(new URL('../src/app/task-complete.ts', import.meta.url), 'utf8');
assert.match(app, /completedAt = new Date\(\)\.toISOString\(\)/);
console.log('plan store complete records completedAt');
