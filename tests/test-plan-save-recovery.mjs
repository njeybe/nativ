// A failed plan save names what was already stored, and the command that finishes the work.
import './helpers/test-home.mjs';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { blockTask } from '../dist/app/task-block.js';
import { escalateTask } from '../dist/app/task-escalate.js';
import { startTask } from '../dist/app/task-start.js';
import { PlanSaveError } from '../dist/core/lock-manager.js';
import { Tier1Liaison } from '../dist/core/tier1-liaison.js';
import { CircuitBreaker } from '../dist/governor/circuit-breaker.js';
import { finalizeTriage } from '../dist/runner/triage-store.js';
import { handleEscalationResolve, handleEscalations } from '../dist/server/routes/triage-routes.js';
import { startStudioServer } from '../dist/server/studio-server.js';
import { STUDIO_KEY_COOKIE, createStudioSession } from '../dist/server/studio-session.js';

console.log('--- Plan save recovery ---');
// Keep triage offline so the deterministic rule decider is used, as tests/test-plan-save-callers.mjs does.
for (const name of ['GEMINI_API_KEY', 'GOOGLE_API_KEY', 'ANTHROPIC_API_KEY']) delete process.env[name];
process.env.NATIV_PROVIDER_CHILD = '1';
(await import('../dist/modules/contracts/index.js')).registerContractUndo();

const PLAN_TEMP = /^master_plan\.json\..+\.tmp$/;
const PLAN_AND_ESCALATION_TEMP = /^(master_plan|escalation)\.json\..+\.tmp$/;
const STALE = '2026-01-01T00:00:00.000Z';
const dirs = [];
process.on('exit', () => {
  for (const dir of dirs) fs.rmSync(dir, { recursive: true, force: true });
});

function tempDir(prefix) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
  dirs.push(dir);
  return dir;
}

const git = (dir, ...args) => execFileSync('git', args, { cwd: dir, encoding: 'utf8' });

// A git project with a tracked a.txt, so task start can record its start commit.
function gitProject() {
  const dir = tempDir('nativ-save-recovery-');
  git(dir, 'init', '-q');
  git(dir, 'config', 'user.email', 't@example.com');
  git(dir, 'config', 'user.name', 'T');
  git(dir, 'config', 'commit.gpgsign', 'false');
  fs.writeFileSync(path.join(dir, '.gitignore'), '.ai/\n.nativ/\n');
  fs.writeFileSync(path.join(dir, 'a.txt'), 'v0\n');
  git(dir, 'add', '-A');
  git(dir, 'commit', '-qm', 'init');
  return dir;
}

// Makes temp files matching pattern fail like a full disk while fn runs; writes come back in finally.
async function withFullDisk(fn, pattern = PLAN_TEMP) {
  const real = fs.writeFileSync;
  fs.writeFileSync = function writeFileSync(file, ...rest) {
    if (!pattern.test(path.basename(String(file)))) return real.call(this, file, ...rest);
    throw Object.assign(new Error('ENOSPC: no space left on device, write'), { code: 'ENOSPC' });
  };
  try {
    return await fn();
  } finally {
    fs.writeFileSync = real;
  }
}

// Runs a plan save on a full disk and returns the message of the PlanSaveError it throws.
async function saveMessageOnFullDisk(fn, pattern = PLAN_TEMP) {
  const err = await withFullDisk(fn, pattern).then(() => null, (e) => e);
  assert.ok(err instanceof PlanSaveError, `expected PlanSaveError, got ${err}`);
  assert.match(err.message, /ENOSPC/);
  return err.message;
}

const TASK = {
  id: 'task-1', title: 'Change a.txt', description: 'Edit a.txt', assignedSubagent: 'backend',
  dependencies: [], targetFiles: ['a.txt'], status: 'in_progress',
  verificationCommand: 'node -e "process.exit(0)"', notes: '',
};
const planPath = (dir) => path.join(dir, '.ai', 'master_plan.json');
const readJson = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));
const taskOf = (dir, taskId) => readJson(planPath(dir)).milestones[0].tasks.find((t) => t.id === taskId);
const escalationsOf = (dir) => readJson(path.join(dir, '.ai', 'escalation.json')).escalations;
const escalationCountOf = (dir) => {
  const file = path.join(dir, '.ai', 'escalation.json');
  return fs.existsSync(file) ? escalationsOf(dir).length : 0;
};

function writePlan(dir, tasks) {
  fs.mkdirSync(path.join(dir, '.ai'), { recursive: true });
  fs.writeFileSync(planPath(dir), JSON.stringify({
    version: '1.0.0', projectName: 'save-recovery', overallStatus: 'in_progress', activeMilestoneId: 'm1',
    lastUpdated: STALE, milestones: [{ id: 'm1', name: 'One', status: 'in_progress', tasks }],
  }, null, 2));
}

// The command that finishes a block the plan could not hold, run on a working disk.
async function runBlock(dir, taskId, reason) {
  const res = await blockTask({ taskId, reason, root: dir });
  assert.equal(res.ok, true, JSON.stringify(res));
}

const RULE = { approved: false, blastRadius: 'high', ruleId: 'R-TEST', message: 'm', violations: [] };
const CONTEXT = { intent: 'test', affected: ['a.txt'], escalationType: 'contract_drift' };

// The third failure escalates the task, but the block cannot be saved, so the task stays in progress.
async function breakerNamesTheBlockToRun() {
  const dir = gitProject();
  writePlan(dir, [{ ...TASK }]);
  const trip = () => CircuitBreaker.recordGuardViolation(dir, 'task-1', RULE, CONTEXT);
  trip();
  trip();
  const message = await saveMessageOnFullDisk(trip);
  assert.match(message, /Task task-1 reached 3 failures and was escalated, but it is not marked blocked/);
  assert.ok(message.includes('nativ task block task-1 --reason "<why>"'), message);
  assert.equal(escalationsOf(dir).length, 1, 'the escalation is filed once');
  assert.equal(taskOf(dir, 'task-1').status, 'in_progress');
  await runBlock(dir, 'task-1', 'Circuit breaker tripped');
  assert.equal(taskOf(dir, 'task-1').status, 'blocked');
}

// Both temp files cannot be written: the trip must not claim an escalation, and a working disk files one.
async function breakerSaysNoEscalationWasRecorded() {
  const dir = gitProject();
  writePlan(dir, [{ ...TASK }]);
  const trip = () => CircuitBreaker.recordGuardViolation(dir, 'task-1', RULE, CONTEXT);
  trip();
  trip();
  const message = await saveMessageOnFullDisk(trip, PLAN_AND_ESCALATION_TEMP);
  assert.ok(!message.includes('was escalated'), message);
  assert.ok(message.includes('nativ task escalate task-1 --details "<why>"'), message);
  assert.equal(escalationCountOf(dir), 0, 'no escalation is stored');
  const input = { taskId: 'task-1', root: dir, details: 'Needs an owner decision', affected: 'a.txt' };
  await escalateTask(input, { contractsBase: dir });
  assert.equal(taskOf(dir, 'task-1').status, 'blocked');
  assert.equal(escalationsOf(dir).length, 1, 'exactly one escalation');
}

// The escalation is filed, then the plan save fails; the task is still in progress.
async function escalateNamesTheBlockToRun() {
  const dir = gitProject();
  writePlan(dir, [{ ...TASK }]);
  const input = { taskId: 'task-1', root: dir, details: 'Needs an owner decision', affected: 'a.txt' };
  const message = await saveMessageOnFullDisk(() => escalateTask(input, { contractsBase: dir }));
  assert.match(message, /Escalation esc-\d+ was filed, but task task-1 is not marked blocked/);
  assert.ok(message.includes('nativ task block task-1 --reason "<why>"'), message);
  assert.equal(escalationsOf(dir).length, 1, 'the escalation is filed once');
  assert.equal(taskOf(dir, 'task-1').status, 'in_progress');
  await runBlock(dir, 'task-1', 'Needs an owner decision');
  assert.equal(taskOf(dir, 'task-1').status, 'blocked');
  assert.equal(escalationsOf(dir).length, 1, 'the block files no second escalation');
}

const CANDIDATE = {
  target: 'db_schema', operation: 'ADD', path: 'tables.users.columns.bio',
  value: { name: 'bio', type: 'TEXT', nullable: true }, reason: 'Profiles need a bio',
};

// A pending escalation whose contract patch adds a bio column, and the task it blocked.
function triageFixture() {
  const dir = gitProject();
  const ai = path.join(dir, '.ai');
  fs.mkdirSync(ai, { recursive: true });
  fs.writeFileSync(path.join(ai, 'db_schema.json'), JSON.stringify({
    tables: [{ name: 'users', columns: [{ name: 'id', type: 'UUID', nullable: false }], indexes: [], foreignKeys: [] }],
  }));
  fs.writeFileSync(path.join(ai, 'escalation.json'), JSON.stringify({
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
  writePlan(dir, [{ ...TASK, id: 'task-profile', status: 'blocked', targetFiles: [] }]);
  return dir;
}

const hasBioColumn = (dir) => readJson(path.join(dir, '.ai', 'db_schema.json'))
  .tables[0].columns.some((c) => c.name === 'bio');
const seenOf = (dir) => handleEscalations(dir, new URLSearchParams()).escalations[0].seen;
const deps = { planCheck: () => null, queueOwnsLoop: () => false };

function assertPatchMessage(message) {
  assert.match(message, /The proposed fix was applied, but task task-profile is still blocked/);
  assert.match(message, /Do not approve it again/);
  assert.ok(message.includes('nativ task start task-profile --force'), message);
}

// The command the patch message names, run on a working disk; the task must then be in progress.
async function startForced(dir) {
  const res = await startTask({ taskId: 'task-profile', root: dir, force: true }, deps);
  assert.equal(res.ok, true, JSON.stringify(res));
  assert.equal(taskOf(dir, 'task-profile').status, 'in_progress');
}

async function triageNamesTheStartAndTheRejection() {
  const dir = triageFixture();
  const evaluation = await new Tier1Liaison(dir, { config: { autoTriageEnabled: true } }).evaluate('esc-1');
  assert.equal(evaluation.autoPatchApplied, true);
  assertPatchMessage(await saveMessageOnFullDisk(() => finalizeTriage(dir, evaluation)));
  assert.ok(hasBioColumn(dir), 'the patch stays in the contract');
  assert.equal(taskOf(dir, 'task-profile').status, 'blocked');
  assert.equal(escalationsOf(dir)[0].status, 'pending_review');
  await startForced(dir);
  const res = await handleEscalationResolve(dir, { escalationId: 'esc-1', decision: 'reject', seen: seenOf(dir) });
  assert.equal(res.ok, true, JSON.stringify(res));
  assert.equal(escalationsOf(dir)[0].status, 'dismissed');
}

const keyOf = (session) => new URL(session.launchUrl('http://127.0.0.1:1/')).searchParams.get('key');
const cookieOf = (session) => `${STUDIO_KEY_COOKIE}=${keyOf(session)}`;

function request(baseUrl, method, pathname, { body, cookie } = {}) {
  const url = new URL(pathname, baseUrl);
  const data = body === undefined ? null : JSON.stringify(body);
  const headers = {};
  if (data) headers['Content-Type'] = 'application/json';
  if (cookie) headers.Cookie = cookie;
  return new Promise((resolve, reject) => {
    const req = http.request(url, { method, headers }, (res) => {
      let text = '';
      res.setEncoding('utf8');
      res.on('data', (c) => (text += c));
      res.on('end', () => resolve({ status: res.statusCode, text, body: text ? JSON.parse(text) : null }));
    });
    req.on('error', reject);
    req.end(data ?? undefined);
  });
}

// The Studio shows the escalation with the stamp that its decision must send back.
async function seenOverHttp(baseUrl, cookie) {
  const res = await request(baseUrl, 'GET', '/api/pipeline/escalations', { cookie });
  return res.body.escalations[0].seen;
}

async function studioApprovalNamesTheStartAndTheRejection() {
  const dir = triageFixture();
  const human = createStudioSession();
  const studio = await startStudioServer({ port: 0, cwd: dir, connections: { dev: null, prod: null }, human });
  try {
    const cookie = cookieOf(human);
    const seen = await seenOverHttp(studio.url, cookie);
    const approve = await withFullDisk(() => request(studio.url, 'POST', '/api/pipeline/escalations/resolve', {
      body: { escalationId: 'esc-1', decision: 'approve', seen }, cookie,
    }));
    assert.equal(approve.status, 500, approve.text);
    assert.equal(approve.body.code, 'PLAN_NOT_SAVED');
    assertPatchMessage(approve.body.error);
    assert.ok(hasBioColumn(dir), 'the patch stays in the contract');
    assert.equal(taskOf(dir, 'task-profile').status, 'blocked');
    await startForced(dir);
    const reject = await request(studio.url, 'POST', '/api/pipeline/escalations/resolve', {
      body: { escalationId: 'esc-1', decision: 'reject', seen: await seenOverHttp(studio.url, cookie) }, cookie,
    });
    assert.equal(reject.status, 200, reject.text);
    assert.equal(escalationsOf(dir)[0].status, 'dismissed');
  } finally {
    await studio.close();
  }
}

// Each case reports on its own, so one failing caller does not hide the others.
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

await test('the breaker names the block to run', breakerNamesTheBlockToRun);
await test('the breaker says when no escalation was recorded', breakerSaysNoEscalationWasRecorded);
await test('the escalation names the block to run', escalateNamesTheBlockToRun);
await test('triage names the start and the rejection to run', triageNamesTheStartAndTheRejection);
await test('the Studio approval names the start and the rejection to run', studioApprovalNamesTheStartAndTheRejection);
if (failures) {
  console.error(`${failures} plan save recovery check(s) failed`);
  process.exitCode = 1;
} else {
  console.log('Plan save recovery tests passed');
}
