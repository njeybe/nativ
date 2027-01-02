// The agent review hard rules accept plan changes that retire tests.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { runHardRules } from '../dist/core/review/hard-rules.js';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'nativ-review-retires-'));
fs.mkdirSync(path.join(root, '.ai'));
process.on('exit', () => fs.rmSync(root, { recursive: true, force: true }));

const task = (id, status) => ({
  id, title: id, description: '', assignedSubagent: 'backend', dependencies: [],
  targetFiles: ['a.ts'], status, verificationCommand: 'true',
});
const plan = {
  version: '1.0.0', projectName: 'd', lastUpdated: 'x', overallStatus: 'in_progress',
  activeMilestoneId: 'm1',
  milestones: [{ id: 'm1', name: 'M', status: 'in_progress',
    tasks: [task('task-1', 'pending'), task('task-2', 'completed'), task('task-3', 'in_progress')] }],
};
const change = (taskId, c) => ({
  kind: 'plan_change',
  record: { id: 'pc-1', status: 'proposed', taskId, change: c, reason: 'why', createdAt: 'x' },
});
const run = (r) => runHardRules(root, plan, r);

assert.equal(run(change('task-1', { retiresTests: ['tests/old.mjs'] })).result, 'review');
assert.equal(run(change('task-1', { retiresTests: ['test/old.mjs'] })).result, 'review');
assert.equal(run(change('task-1', { retiresTests: ['../old.test.mjs'] })).rule, 'H3');
const bad = run(change('task-1', { retiresTests: ['src/old.mjs'] }));
assert.equal(bad.rule, 'H3');
assert.equal(bad.result, 'reject');
assert.equal(run(change('task-2', { retiresTests: ['tests/old.mjs'] })).rule, 'H3');
assert.equal(run(change('task-3', { retiresTests: ['tests/old.mjs'] })).result, 'review');
console.log('  ok review hard rules handle retiresTests');
