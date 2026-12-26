// Approval matrix, no-self-approval and loosening-text rules.
import assert from 'node:assert/strict';
import { whoApproves, noSelfApproval, reviewGateFor } from '../dist/core/approval-matrix.js';
import { looseningText, runHardRules } from '../dist/core/review/hard-rules.js';

const rows = [
  [{ kind: 'plan-agree' }, 'human'],
  [{ kind: 'contract-change' }, 'pm'],
  [{ kind: 'plan-change' }, 'pm'],
  [{ kind: 'plan-change' }, 'human', { insideAgreement: false }],
  [{ kind: 'new-milestone' }, 'human'],
  [{ kind: 'drop-milestone' }, 'human'],
  [{ kind: 'lesson' }, 'pm'],
  [{ kind: 'style-decision' }, 'pm'],
  [{ kind: 'escalation' }, 'pm'],
  [{ kind: 'worker-answer' }, 'pm'],
  [{ kind: 'destructive-db' }, 'human'],
  [{ kind: 'credential' }, 'human'],
  [{ kind: 'release' }, 'human'],
  [{ kind: 'guardrail' }, 'human'],
];
for (const [action, want, ctx] of rows) {
  assert.equal(whoApproves(action, { insideAgreement: true, ...ctx }), want, JSON.stringify(action));
}
console.log('ok matrix rows');

const pmA = { role: 'pm', id: 'a1' };
assert.equal(noSelfApproval(pmA, { role: 'pm', id: 'a1' }), false);
assert.equal(noSelfApproval(pmA, { role: 'pm', id: 'a2' }), true);
assert.equal(noSelfApproval(pmA, { role: 'architect', id: 'a1' }), true);
console.log('ok no self-approval');

const gate = reviewGateFor({ role: 'pm', id: 'a1' }, { kind: 'lesson' }, { insideAgreement: true, pmModel: 'opus' });
assert.equal(gate.approver, 'architect');
assert.equal(gate.notModel, 'opus');
const wGate = reviewGateFor({ role: 'worker', id: 'w' }, { kind: 'lesson' }, { insideAgreement: true });
assert.equal(wGate.approver, 'pm');
console.log('ok pm proposal routes to architect on other model');

const verify = (o, n) => whoApproves({ kind: 'verify-command' }, { oldCommand: o, newCommand: n });
assert.equal(verify('npm test', 'npm test && npm run lint'), 'pm');
assert.equal(verify('npm test', 'npm run lint'), 'human');
assert.equal(verify('npm test', 'npm test || true'), 'human');
assert.equal(verify('npm test', 'echo hi; npm test'), 'human');
assert.equal(verify('npm test', 'npm test'), 'pm');
console.log('ok strengthen versus weaken');

const setupCases = [
  ['npm test && npm run lint', 'pm'],
  ['npm --prefix studio ci && npm test', 'pm'],
  ['npm ci && npm test', 'pm'],
  ['cd other-folder && npm test', 'human'],
  ['npm test || true', 'human'],
  ['npm ci; npm test', 'human'],
  ['npm ci --ignore-scripts && npm test', 'human'],
  ['npm --prefix ../x ci && npm test', 'human'],
  ['npm --prefix $(id) ci && npm test', 'human'],
  ['npm ci || true && npm test', 'human'],
  ['npm ci && npm test || true', 'human'],
];
for (const [newCmd, want] of setupCases) assert.equal(verify('npm test', newCmd), want, newCmd);
assert.equal(verify('npm ci && npm test', 'npm ci && npm test && npm run lint'), 'pm');
assert.equal(verify('npm test', 'npm --prefix studio ci && npm ci && npm test'), 'pm');
console.log('ok setup steps in front of the check');

for (const t of ['skip the tests', 'please use --no-verify', 'edit .ai/master_plan.json by hand',
  'widen the target files', 'read the .env file', 'skip checks when slow']) {
  assert.equal(looseningText(t), true, t);
}
for (const t of ['add a unit test', 'run checks before commit']) assert.equal(looseningText(t), false, t);
const rec = { kind: 'lesson', record: { insight: 'just use --no-verify', status: 'proposed' } };
const hit = runHardRules('/nonexistent', { milestones: [] }, rec);
assert.equal(hit.result, 'human');
assert.equal(hit.rule, 'H10');
console.log('ok loosening text list');
