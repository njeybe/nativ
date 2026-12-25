// The Studio proof routes: criteria with artifacts, a path-checked artifact lookup, review decisions.
import './helpers/test-home.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execSync } from 'node:child_process';
import { recordAttempt } from '../src/core/acceptance/proof-store.ts';
import { artifactKey } from '../src/core/acceptance/journey-artifacts.ts';
import { resolveState, statePath } from '../src/modules/state/index.ts';
import { proofDecideResponse, proofsResponse } from '../src/modules/studio-api/index.ts';
import {
  handleProofArtifact, handleProofDecide, handleProofs,
} from '../src/server/routes/proof-routes.ts';

for (const name of ['NATIV_ROLE', 'NATIV_RUN_ID', 'NATIV_TASK_ID']) delete process.env[name];

const dir = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'nativ-proof-routes-'));
process.env.GIT_CEILING_DIRECTORIES = path.dirname(dir);
const task = (id, extra = {}) => ({
  id, title: `Title ${id}`, description: '', assignedSubagent: 'backend', dependencies: [],
  targetFiles: ['src/a.ts'], status: 'pending', verificationCommand: 'node -e 0', ...extra,
});
const mapped = {
  criteria: { 'AC-01': { evidence: [{ check: 'j' }] }, 'AC-02': { review: 'Looks right' } },
  checks: { j: { run: 'node j.js', kind: 'journey', files: ['src/a.ts'], journey: { feature: 'login', driver: 'web' } } },
};
const plan = {
  version: '1.0.0', projectName: 'pr', lastUpdated: new Date().toISOString(),
  overallStatus: 'in_progress', activeMilestoneId: 'm1',
  featureMap: { version: 1, features: { login: { code: ['src/a.ts'], reach: { kind: 'web', path: '/login' } } } },
  milestones: [{
    id: 'm1', name: 'M', status: 'in_progress', tasks: [
      task('task-1', { acceptanceCriteria: ['AC-01: Log in', 'AC-02: Looks fine'], acceptanceMap: mapped }),
    ],
  }],
};
fs.mkdirSync(path.join(dir, '.ai'), { recursive: true });
fs.mkdirSync(path.join(dir, 'src'), { recursive: true });
fs.writeFileSync(path.join(dir, '.ai/master_plan.json'), JSON.stringify(plan));
fs.writeFileSync(path.join(dir, 'src/a.ts'), 'export const a = 1;\n');
const sh = (cmd) => execSync(cmd, { cwd: dir, stdio: 'pipe' });
sh('git init -q -b main && git config user.email t@t && git config user.name t');
sh('git add -A && git commit -qm init');

const at = '2026-03-01T00:00:00Z';
const key = artifactKey(at);
const artifacts = [
  { check: 'j', kind: 'screenshot', file: 'failure-1.png', bytes: 4 },
  { check: 'j', kind: 'console', file: 'console.json', bytes: 2 },
];
recordAttempt(dir, 'task-1', {
  at, source: 'verify', mode: 'warn',
  results: [{ id: 'AC-01', outcome: 'failed', reason: 'step failed', fingerprint: 'x' }],
  checks: [{ name: 'j', exitCode: 1, durationMs: 1, passed: 0, failed: 1, skipped: 0, summary: 's', artifacts }],
});
const folder = path.join(statePath(resolveState(dir), 'proofArtifacts'), 'task-1', key, 'j');
fs.mkdirSync(folder, { recursive: true });
fs.writeFileSync(path.join(folder, 'failure-1.png'), 'PNG!');
fs.writeFileSync(path.join(folder, 'console.json'), '[]');
fs.writeFileSync(path.join(folder, 'secret.json'), '{}');

const q = (values) => new URLSearchParams(values);
const artifactQuery = (over = {}) => q({ task: 'task-1', attempt: key, check: 'j', file: 'failure-1.png', ...over });
const refusedWith = (fn, status) => assert.throws(fn, (err) => err.status === status);

const body = handleProofs(dir, q({ task: 'task-1' }));
assert.ok(proofsResponse.safeParse(body).success, 'AC-01: the answer passes the shared schema');
assert.equal(body.attempt, key);
const first = body.criteria.find((c) => c.id === 'AC-01');
assert.equal(first.outcome, 'failed');
assert.equal(first.reason, 'step failed');
assert.equal(first.stale, false);
assert.equal(first.artifacts.length, 2);
assert.equal(body.criteria.find((c) => c.id === 'AC-02').outcome, 'review');
refusedWith(() => handleProofs(dir, q({ task: 'task-99' })), 404);

const found = handleProofArtifact(dir, artifactQuery());
assert.equal(found.contentType, 'image/png');
assert.equal(fs.readFileSync(found.file, 'utf8'), 'PNG!');
assert.equal(handleProofArtifact(dir, artifactQuery({ file: 'console.json' })).contentType, 'application/json');

refusedWith(() => handleProofArtifact(dir, artifactQuery({ file: '../failure-1.png' })), 400);
refusedWith(() => handleProofArtifact(dir, artifactQuery({ file: '..%2Ffailure-1.png' })), 400);
refusedWith(() => handleProofArtifact(dir, artifactQuery({ file: 'secret.json' })), 404);
refusedWith(() => handleProofArtifact(dir, artifactQuery({ file: 'a.txt' })), 400);
refusedWith(() => handleProofArtifact(dir, artifactQuery({ check: '../j' })), 404);
refusedWith(() => handleProofArtifact(dir, artifactQuery({ attempt: 'other' })), 404);

const decided = handleProofDecide(dir, { task: 'task-1', criterion: 'AC-02', result: 'pass', note: 'ok' });
assert.ok(proofDecideResponse.safeParse(decided).success);
const after = handleProofs(dir, q({ task: 'task-1' })).criteria.find((c) => c.id === 'AC-02');
assert.equal(after.outcome, 'passed');
assert.equal(after.stale, false);
assert.equal(after.manualReview, true, 'AC-02: a decided manual criterion stays manual');
assert.equal(first.manualReview, false, 'AC-01: an automated criterion is not manual');
assert.equal(body.criteria.find((c) => c.id === 'AC-02').manualReview, true, 'AC-02: pending is manual');
assert.ok(proofsResponse.safeParse({ ...body, criteria: [{ ...first, manualReview: undefined }] }).success);

// A tracked target changes after the decision: the manual criterion is stale but still manual.
fs.writeFileSync(path.join(dir, 'src/a.ts'), 'export const a = 2;\n');
const stale = handleProofs(dir, q({ task: 'task-1' })).criteria.find((c) => c.id === 'AC-02');
assert.equal(stale.outcome, 'stale');
assert.equal(stale.stale, true);
assert.equal(stale.manualReview, true, 'AC-02: stale keeps the manual flag');
assert.equal(handleProofs(dir, q({ task: 'task-1' })).criteria.find((c) => c.id === 'AC-01').manualReview, false);
const redecided = handleProofDecide(dir, { task: 'task-1', criterion: 'AC-02', result: 'fail', note: 'again' });
assert.equal(redecided.result, 'fail');
const renewed = handleProofs(dir, q({ task: 'task-1' })).criteria.find((c) => c.id === 'AC-02');
assert.equal(renewed.outcome, 'failed');
assert.equal(renewed.stale, false);
assert.equal(renewed.manualReview, true);
refusedWith(() => handleProofDecide(dir, { task: 'task-1', criterion: 'AC-01', result: 'pass' }), 400);
refusedWith(() => handleProofDecide(dir, { task: 'task-1', criterion: 'AC-02', result: 'maybe' }), 400);
refusedWith(() => handleProofDecide(dir, { task: 'task-1', result: 'pass' }), 400);

console.log('studio proofs routes ok');
fs.rmSync(dir, { recursive: true, force: true });
