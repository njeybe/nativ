// A failed plan save leaves undo, answers and bulk review repeatable, and names what was not saved.
import './helpers/test-home.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { CircuitBreaker } from '../dist/governor/circuit-breaker.js';
import { PlanSaveError } from '../dist/core/lock-manager.js';
import { answerQuestion, askQuestion, readAnswers } from '../dist/core/questions.js';
import { bulkApprove, bulkUndo } from '../dist/core/review/bulk.js';
import { undoDigestEntry } from '../dist/core/review/undo.js';
import { Tier1Liaison } from '../dist/core/tier1-liaison.js';
import { finalizeTriage } from '../dist/runner/triage-store.js';

console.log('--- Plan save retry ---');
// Keep triage offline so the deterministic rule decider is used, as tests/test-plan-save-recovery.mjs does.
for (const name of ['GEMINI_API_KEY', 'GOOGLE_API_KEY', 'ANTHROPIC_API_KEY']) delete process.env[name];
process.env.NATIV_PROVIDER_CHILD = '1';
(await import('../dist/modules/contracts/index.js')).registerContractUndo();

const PLAN_TEMP = /^master_plan\.json\..+\.tmp$/;
const PLAN_AND_ESCALATION_TEMP = /^(master_plan|escalation)\.json\..+\.tmp$/;
const STALE = '2026-01-01T00:00:00.000Z';
const START = Date.parse('2026-12-04T10:00:00Z');
const dirs = [];
process.on('exit', () => {
  for (const dir of dirs) fs.rmSync(dir, { recursive: true, force: true });
});

function tempDir() {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'nativ-save-retry-')));
  dirs.push(dir);
  return dir;
}

// Makes plan saves fail like a full disk while fn runs; a marker limits the failure to saves holding it.
async function withFullDisk(fn, pattern = PLAN_TEMP, marker = '') {
  const real = fs.writeFileSync;
  fs.writeFileSync = function writeFileSync(file, data, ...rest) {
    const failing = pattern.test(path.basename(String(file))) && String(data).includes(marker);
    if (!failing) return real.call(this, file, data, ...rest);
    throw Object.assign(new Error('ENOSPC: no space left on device, write'), { code: 'ENOSPC' });
  };
  try {
    return await fn();
  } finally {
    fs.writeFileSync = real;
  }
}

// Runs fn on a full disk and returns the PlanSaveError it throws.
async function saveErrorOnFullDisk(fn, pattern = PLAN_TEMP) {
  const err = await withFullDisk(fn, pattern).then(() => null, (e) => e);
  assert.ok(err instanceof PlanSaveError, `expected PlanSaveError, got ${err}`);
  assert.match(err.message, /ENOSPC/);
  return err;
}

const TASK = (id, extra = {}) => ({
  id, title: id, description: 'd', assignedSubagent: 'backend', dependencies: [], targetFiles: [],
  status: 'pending', verificationCommand: 'node -e "process.exit(0)"', notes: '', ...extra,
});
const aiFile = (dir, name) => path.join(dir, '.ai', name);
const readJson = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));
const textOf = (file) => fs.readFileSync(file, 'utf8');
const taskOf = (dir, taskId) => readJson(aiFile(dir, 'master_plan.json')).milestones[0].tasks
  .find((t) => t.id === taskId);
const escalationsOf = (dir) => readJson(aiFile(dir, 'escalation.json')).escalations;
const escalationCountOf = (dir) => {
  return fs.existsSync(aiFile(dir, 'escalation.json')) ? escalationsOf(dir).length : 0;
};
const hasBioColumn = (dir) => readJson(aiFile(dir, 'db_schema.json')).tables[0].columns
  .some((c) => c.name === 'bio');

function writePlan(dir, tasks) {
  fs.mkdirSync(aiFile(dir, ''), { recursive: true });
  fs.writeFileSync(aiFile(dir, 'master_plan.json'), JSON.stringify({
    version: '1.0.0', projectName: 'save-retry', overallStatus: 'in_progress', activeMilestoneId: 'm1',
    lastUpdated: STALE, milestones: [{ id: 'm1', name: 'One', status: 'in_progress', tasks }],
  }, null, 2));
}

const CANDIDATE = {
  target: 'db_schema', operation: 'ADD', path: 'tables.users.columns.bio',
  value: { name: 'bio', type: 'TEXT', nullable: true }, reason: 'Profiles need a bio',
};

// An escalation whose contract patch adds a bio column to users; no plan yet.
function patchFixture() {
  const dir = tempDir();
  fs.mkdirSync(aiFile(dir, ''), { recursive: true });
  fs.writeFileSync(aiFile(dir, 'db_schema.json'), JSON.stringify({
    tables: [{ name: 'users', columns: [{ name: 'id', type: 'UUID', nullable: false }], indexes: [], foreignKeys: [] }],
  }));
  fs.writeFileSync(aiFile(dir, 'escalation.json'), JSON.stringify({
    version: '1.0.0',
    escalations: [{
      id: 'esc-1', taskId: 'task-profile', status: 'pending_review',
      summary: 'users table has no bio column', details: '',
      proposedPatch: {
        kind: 'contract_patch', proposalId: 'heal-1', strategy: 'add_missing_target',
        rationale: 'Add the column', requiresHumanApproval: true, candidatesEvaluated: 1,
        verificationProof: {
          isolated: true, method: 'sandbox_governor_replay', passed: true, checks: [],
          verifiedAt: STALE, durationMs: 1,
        },
        generatedAt: STALE, candidate: CANDIDATE, original: CANDIDATE,
      },
    }],
  }));
  return dir;
}

// A failed undo on a full disk changes no file, so the same undo can run again and finish.
async function undoRunsAgainAfterFailedSave() {
  const dir = patchFixture();
  const evaluation = await new Tier1Liaison(dir, { config: { autoTriageEnabled: true } }).evaluate('esc-1');
  assert.equal(evaluation.autoPatchApplied, true);
  await finalizeTriage(dir, evaluation);
  assert.notEqual(escalationsOf(dir)[0].status, 'pending_review', 'the patch resolved the escalation');
  const digestId = readJson(aiFile(dir, 'review_digest.json')).entries[0].id;
  writePlan(dir, [TASK('task-profile', { status: 'pending' })]);
  const files = ['db_schema.json', 'escalation.json'];
  const before = files.map((name) => textOf(aiFile(dir, name)));
  await saveErrorOnFullDisk(() => undoDigestEntry(dir, digestId));
  assert.deepEqual(files.map((name) => textOf(aiFile(dir, name))), before);
  const res = undoDigestEntry(dir, digestId);
  assert.equal(res.ok, true, JSON.stringify(res));
  assert.equal(hasBioColumn(dir), false, 'the column is gone');
  assert.equal(escalationsOf(dir)[0].status, 'pending_review');
  assert.equal(taskOf(dir, 'task-profile').status, 'blocked');
}

// The failed save already stored the first answer; the retry replaces it, so one answer is kept.
async function answerRunsAgainAfterFailedSave() {
  const dir = tempDir();
  writePlan(dir, [TASK('task-1', { status: 'in_progress' })]);
  const asked = await askQuestion(dir, 'task-1', 'Which branch?', 'agent');
  assert.equal(asked.ok, true, JSON.stringify(asked));
  await saveErrorOnFullDisk(() => answerQuestion(dir, 'task-1', 'First', undefined, 'owner'));
  assert.ok(taskOf(dir, 'task-1').pendingQuestion, 'the question is still pending');
  const res = await answerQuestion(dir, 'task-1', 'Second', undefined, 'owner');
  assert.equal(res.ok, true, JSON.stringify(res));
  assert.equal(taskOf(dir, 'task-1').pendingQuestion, undefined, 'the question is cleared');
  const answers = readAnswers(dir, 'task-1');
  assert.equal(answers.length, 1, JSON.stringify(answers));
  assert.equal(answers[0].answer, 'Second');
}

// Two low-risk plan changes on two tasks, each with its own note.
function bulkFixture() {
  const dir = tempDir();
  writePlan(dir, [TASK('t1', { notes: 'old' }), TASK('t2', { notes: 'old' })]);
  const change = (id, taskId, notes) => ({
    id, status: 'proposed', taskId, change: { notes }, reason: 'r', createdAt: '2026-01-01T00:00:00Z',
  });
  fs.writeFileSync(aiFile(dir, 'plan_changes.json'), JSON.stringify({
    version: '1.0.0', changes: [change('pc-01', 't1', 'first note'), change('pc-02', 't2', 'second note')],
  }));
  return dir;
}

// Only the save holding the second note fails: the first change is approved and batched.
async function bulkKeepsWhatWasApproved() {
  const dir = bulkFixture();
  const approve = () => bulkApprove(dir, undefined, { by: 'Ann', now: () => START });
  const res = await withFullDisk(approve, PLAN_TEMP, 'second note');
  assert.deepEqual(res.batch.items.map((i) => i.ref), ['pc-01']);
  assert.equal(res.skipped.length, 1, JSON.stringify(res.skipped));
  assert.equal(res.skipped[0].ref, 'pc-02');
  assert.match(res.skipped[0].reason, /could not be saved/);
  const statuses = readJson(aiFile(dir, 'plan_changes.json')).changes.map((c) => c.status);
  assert.deepEqual(statuses, ['approved', 'proposed']);
  assert.equal(taskOf(dir, 't1').notes, 'first note');
  assert.equal(taskOf(dir, 't2').notes, 'old');
}

// Every save fails during a bulk undo: each item is reported, and a retry on a working disk finishes.
async function bulkUndoRunsAgainAfterFailedSave() {
  const dir = bulkFixture();
  const batch = bulkApprove(dir, undefined, { by: 'Ann', now: () => START }).batch;
  const undo = (offsetMs) => bulkUndo(dir, batch.id, { by: 'Ann', now: () => START + offsetMs });
  const failed = await withFullDisk(() => undo(60_000));
  assert.deepEqual(failed.value.undone, []);
  assert.deepEqual(failed.value.failed.map((f) => f.ref), ['pc-02', 'pc-01']);
  assert.match(failed.value.failed[0].reason, /could not be saved/);
  const res = undo(61_000);
  assert.deepEqual(res.value.failed, []);
  assert.deepEqual(res.value.undone, ['pc-02', 'pc-01']);
  const statuses = readJson(aiFile(dir, 'plan_changes.json')).changes.map((c) => c.status);
  assert.deepEqual(statuses, ['proposed', 'proposed']);
}

const RULE = { approved: false, blastRadius: 'high', ruleId: 'R-TEST', message: 'm', violations: [] };
const PATCH = { ...CANDIDATE, taskId: 'task-1' };

// Two failures on a working disk; the third, which trips the breaker, runs on the given disk.
async function tripMessage(dir, pattern) {
  const fail = () => CircuitBreaker.recordFailure(dir, 'task-1', PATCH, RULE);
  fail();
  fail();
  return (await saveErrorOnFullDisk(fail, pattern)).message;
}

// The escalation is filed before the block cannot be saved, so the message says it was escalated.
async function breakerSaysTheEscalationWasFiled() {
  const dir = tempDir();
  writePlan(dir, [TASK('task-1')]);
  const message = await tripMessage(dir, PLAN_TEMP);
  assert.match(message, /Task task-1 reached 3 failures and was escalated/, message);
  assert.ok(message.includes('nativ task block task-1 --reason "<why>"'), message);
  assert.equal(escalationCountOf(dir), 1, 'one escalation is stored');
}

// With the plan and the escalation both unsaved, the message must not claim an escalation.
async function breakerNamesEscalationWhenNothingIsStored() {
  const dir = tempDir();
  writePlan(dir, [TASK('task-1')]);
  const message = await tripMessage(dir, PLAN_AND_ESCALATION_TEMP);
  assert.ok(!message.includes('was escalated'), message);
  assert.ok(message.includes('nativ task escalate task-1 --details "<why>"'), message);
  assert.equal(escalationCountOf(dir), 0, 'no escalation is stored');
}

// Each case reports on its own, so one failing case does not hide the others.
let failures = 0;
async function test(name, fn) {
  try {
    await fn();
    console.log(`  ok  ${name}`);
  } catch (err) {
    failures++;
    console.error(`  FAIL ${name}\n${err.stack ?? err}`);
  }
}

await test('an undo runs again after a failed plan save', undoRunsAgainAfterFailedSave);
await test('an answer runs again after a failed plan save', answerRunsAgainAfterFailedSave);
await test('a bulk approval keeps what it approved and names what was not saved', bulkKeepsWhatWasApproved);
await test('a bulk undo reports what it could not undo and finishes on a retry', bulkUndoRunsAgainAfterFailedSave);
await test('the breaker says the escalation was filed', breakerSaysTheEscalationWasFiled);
await test('the breaker names the escalation to file when nothing was stored',
  breakerNamesEscalationWhenNothingIsStored);
if (failures) {
  console.error(`${failures} plan save retry check(s) failed`);
  process.exitCode = 1;
} else {
  console.log('Plan save retry tests passed');
}
