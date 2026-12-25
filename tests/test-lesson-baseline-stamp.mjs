import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { decideProposal } from '../src/app/decide.ts';
import { proposeLearning, loadLearnings } from '../src/core/learnings.ts';
import { mintGrant } from '../src/core/grants.ts';
import { writeAgreement } from '../src/core/plan-agreement.ts';
import { resolveState, statePath } from '../src/modules/state/index.ts';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'baseline-stamp-'));
fs.mkdirSync(path.join(root, '.ai'));
fs.mkdirSync(path.join(root, '.nativ'));
const mk = (id, status) => ({
  id, title: id, description: '', assignedSubagent: 'backend', dependencies: [],
  targetFiles: ['src/core/' + id + '.ts'], status, verificationCommand: 'true && true', notes: '',
});
fs.writeFileSync(path.join(root, '.ai', 'master_plan.json'), JSON.stringify({
  version: '1.0.0', projectName: 'demo', lastUpdated: '2026-01-01T00:00:00.000Z',
  overallStatus: 'in_progress', activeMilestoneId: 'm1',
  milestones: [{ id: 'm1', name: 'M', status: 'in_progress',
    tasks: [
      mk('t1', 'completed'), mk('t2', 'completed'), mk('t3', 'pending'),
      mk('t4', 'completed'), mk('t5', 'completed'), mk('t6', 'completed'), mk('t7', 'completed'),
    ] }],
}));
fs.writeFileSync(path.join(root, 'plan.md'), 'plan');
const record = (id, firstTry) => ({
  taskId: id, milestoneId: 'm1', doer: { role: 'backend', model: null, lane: null },
  attempts: [{ at: '2026-01-01T00:00:00.000Z', pass: firstTry, class: firstTry ? 'pass' : 'fail' }],
  firstTry, attemptsToPass: 1, violations: { late: 0 }, tokens: {}, costUsd: null,
  shape: { issues: 0, byKind: {} }, lines: null, findings: {}, fixedBy: [],
  upTo: '2026-01-01T00:00:00.000Z',
});
fs.writeFileSync(path.join(root, '.nativ', 'scorecard.json'), JSON.stringify({
  v: 1, coveredThrough: null,
  tasks: {
    t1: record('t1', true), t2: record('t2', false), t4: record('t4', true),
    t5: record('t5', false), t6: record('t6', true), t7: record('t7', false),
  },
}));
const home = process.cwd();
process.chdir(root);
writeAgreement(root, {
  planHash: 'h', milestoneIds: ['m1'], taskIds: { m1: ['t1', 't2', 't3', 't4', 't5', 't6', 't7'] },
  goals: [{ id: 'G1', text: 'core work', areas: ['src/**'] }], at: 'now', by: 'human',
});
const l = proposeLearning(root, {
  insight: 'x', role: 'backend', files: ['src/core/'], source: 'suggested', evidence: [],
});
const grantKey = () => 'test-key';
const dir = statePath(resolveState(root), 'grants');
const args = `lesson ${l.id} approve`;
mintGrant({ dir, verb: 'decide', args, caller: 'pm', sessionId: 's', keyProvider: grantKey });
const out = decideProposal({
  kind: 'lesson', id: l.id, decision: 'approve', grantKey, args,
  goal: 'G1', serves: 't3', source: 'plan:plan.md', risk: 'low', reason: 'ok',
});
assert.equal(out.failed, false, JSON.stringify(out.lines));
const got = loadLearnings(root).learnings.find((x) => x.id === l.id);
assert.equal(got.effect.firstTryBaseline, 0.5);
assert.equal(got.effect.baselineTasks, 6);
process.chdir(home);
console.log('baseline stamp ok');
