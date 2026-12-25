import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { decideProposal } from '../src/app/decide.ts';
import { handleSuggestedLessons } from '../src/server/routes/digest-routes.ts';
import { loadLearnings, proposeLearning } from '../src/core/learnings.ts';
import { grantDelegation } from '../src/core/delegation.ts';
import { mintGrant } from '../src/core/grants.ts';
import { writeAgreement } from '../src/core/plan-agreement.ts';
import { candidatesFile, loadCandidates, saveCandidates } from '../src/modules/learning/index.ts';
import { resolveState, statePath } from '../src/modules/state/index.ts';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'decide-'));
fs.mkdirSync(path.join(root, '.ai'));
fs.mkdirSync(path.join(root, '.nativ'));
const task = {
  id: 't1', title: 't1', description: '', assignedSubagent: 'backend', dependencies: [],
  targetFiles: ['src/a.ts'], status: 'pending', verificationCommand: 'true && true', notes: '',
};
fs.writeFileSync(path.join(root, '.ai', 'master_plan.json'), JSON.stringify({
  version: '1.0.0', projectName: 'demo', lastUpdated: '2026-01-01T00:00:00.000Z',
  overallStatus: 'in_progress', activeMilestoneId: 'm1',
  milestones: [{ id: 'm1', name: 'M', status: 'in_progress', tasks: [task] }],
}));
fs.writeFileSync(path.join(root, 'plan.md'), 'plan');
const home = process.cwd();
process.chdir(root);
writeAgreement(root, {
  planHash: 'h', milestoneIds: ['m1'], taskIds: { m1: ['t1'] },
  goals: [{ id: 'G1', text: 'src work', areas: ['src/**'] }], at: 'now', by: 'human',
});

const cand = {
  id: 'lc-a', fingerprint: 'fp-a', kind: 'violation', area: 'src/', role: 'backend', codes: [],
  evidence: [], confidence: 0.8, firstAt: '', lastAt: '', status: 'open',
};
const file = candidatesFile(root);
fs.mkdirSync(path.dirname(file), { recursive: true });
saveCandidates(file, { candidates: [cand], rejected: {} });
const l = proposeLearning(root, { insight: 'x', source: 'suggested', candidateId: 'lc-a', evidence: [] });
proposeLearning(root, { insight: 'plain' });
assert.equal(handleSuggestedLessons(root).lessons.length, 1);

const grantKey = () => 'test-key';
const dir = statePath(resolveState(root), 'grants');
const args = `lesson ${l.id} reject`;
mintGrant({ dir, verb: 'decide', args, caller: 'pm', sessionId: 's', keyProvider: grantKey });
const out = decideProposal({
  kind: 'lesson', id: l.id, decision: 'reject', grantKey, args,
  goal: 'G1', serves: 't1', source: 'plan:plan.md', risk: 'low', reason: 'ok',
});
assert.equal(out.failed, false, JSON.stringify(out.lines));
const store = loadCandidates(file);
assert.equal(store.candidates[0].status, 'rejected');
assert.ok(store.rejected['fp-a']);

// After a release the agreement has no goal for a lesson; a lesson delegation still decides it.
writeAgreement(root, {
  planHash: 'h', milestoneIds: ['m0'], taskIds: { m0: ['t0'] }, goals: [], at: 'now', by: 'human',
});
grantDelegation(root, { by: 'human', scope: ['lesson'] });
const second = proposeLearning(root, { insight: 'after a release' });
const secondArgs = `lesson ${second.id} approve`;
mintGrant({ dir, verb: 'decide', args: secondArgs, caller: 'pm', sessionId: 's', keyProvider: grantKey });
const approved = decideProposal({
  kind: 'lesson', id: second.id, decision: 'approve', grantKey, args: secondArgs,
  source: 'plan:plan.md', risk: 'low', reason: 'ok',
});
assert.equal(approved.failed, false, JSON.stringify(approved.lines));
assert.equal(loadLearnings(root).learnings.find((x) => x.id === second.id).status, 'approved');
process.chdir(home);
console.log('ok');
