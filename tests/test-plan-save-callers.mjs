// Callers of a plan change must not report a change the plan could not hold (full disk, I/O error).
import './helpers/test-home.mjs';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { PlanSaveError } from '../dist/core/lock-manager.js';
import { readEvents } from '../dist/core/activity/event-log.js';
import { Tier1Liaison } from '../dist/core/tier1-liaison.js';
import { CircuitBreaker } from '../dist/governor/circuit-breaker.js';
import { finalizeTriage } from '../dist/runner/triage-store.js';
import { startStudioServer } from '../dist/server/studio-server.js';
import { STUDIO_KEY_COOKIE, createStudioSession } from '../dist/server/studio-session.js';

console.log('--- Plan save callers ---');
// Keep triage offline so the deterministic rule decider is used, as tests/test-triage-digest.mjs does.
for (const name of ['GEMINI_API_KEY', 'GOOGLE_API_KEY', 'ANTHROPIC_API_KEY']) delete process.env[name];
process.env.NATIV_PROVIDER_CHILD = '1';
(await import('../dist/modules/contracts/index.js')).registerContractUndo();

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const cli = path.join(repo, 'bin', 'cli.js');
const fullDiskUrl = pathToFileURL(path.join(repo, 'tests', 'helpers', 'full-disk.mjs')).href;
const PLAN_TEMP = /^master_plan\.json\..+\.tmp$/;
const dirs = [];
process.on('exit', () => {
  for (const dir of dirs) fs.rmSync(dir, { recursive: true, force: true });
});

function tempDir(prefix) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
  dirs.push(dir);
  return dir;
}

// Makes plan temp files fail as on a full disk while fn runs; the real write comes back in finally.
async function withFullDisk(fn) {
  const real = fs.writeFileSync;
  fs.writeFileSync = function writeFileSync(file, ...rest) {
    if (!PLAN_TEMP.test(path.basename(String(file)))) return real.call(this, file, ...rest);
    throw Object.assign(new Error('ENOSPC: no space left on device, write'), { code: 'ENOSPC' });
  };
  try {
    return await fn();
  } finally {
    fs.writeFileSync = real;
  }
}

function assertSaveError(err) {
  assert.ok(err instanceof PlanSaveError, `expected PlanSaveError, got ${err}`);
  assert.match(err.message, /could not be saved/);
  assert.match(err.message, /ENOSPC/);
  return true;
}

const STALE = '2026-01-01T00:00:00.000Z';
const TASK = {
  id: 'task-1', title: 'Change a.txt', description: 'Edit a.txt', assignedSubagent: 'backend',
  dependencies: [], targetFiles: ['a.txt'], status: 'pending',
  verificationCommand: 'node -e "process.exit(0)"', notes: '',
};
const oneMilestone = (tasks) => [{ id: 'm1', name: 'One', status: 'in_progress', tasks }];
const planPath = (dir) => path.join(dir, '.ai', 'master_plan.json');
const readPlan = (dir) => JSON.parse(fs.readFileSync(planPath(dir), 'utf8'));

function writePlan(dir, milestones) {
  fs.mkdirSync(path.join(dir, '.ai'), { recursive: true });
  fs.writeFileSync(planPath(dir), JSON.stringify({
    version: '1.0.0', projectName: 'save-callers', overallStatus: 'in_progress', activeMilestoneId: 'm1',
    lastUpdated: STALE, milestones,
  }, null, 2));
}

const RULE = { approved: false, blastRadius: 'high', ruleId: 'R-TEST', message: 'm', violations: [] };
const CONTEXT = { intent: 'test', affected: ['a.txt'], escalationType: 'contract_drift' };

async function breakerKeepsTaskOpenWhenSaveFails() {
  const dir = tempDir('nativ-save-breaker-');
  writePlan(dir, oneMilestone([{ ...TASK, status: 'in_progress' }]));
  for (let i = 0; i < 2; i += 1) CircuitBreaker.recordGuardViolation(dir, 'task-1', RULE, CONTEXT);
  await assert.rejects(
    withFullDisk(() => CircuitBreaker.recordGuardViolation(dir, 'task-1', RULE, CONTEXT)),
    assertSaveError,
  );
  assert.equal(readPlan(dir).milestones[0].tasks[0].status, 'in_progress');
}

const CANDIDATE = {
  target: 'db_schema', operation: 'ADD', path: 'tables.users.columns.bio',
  value: { name: 'bio', type: 'TEXT', nullable: true }, reason: 'Profiles need a bio',
};

// The same fixture as tests/test-triage-digest.mjs, with the task already blocked in the plan.
function triageFixture() {
  const dir = tempDir('nativ-save-triage-');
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
  writePlan(dir, oneMilestone([{ ...TASK, id: 'task-profile', status: 'blocked', targetFiles: [] }]));
  return dir;
}

const escalationOf = (dir) => JSON.parse(fs.readFileSync(path.join(dir, '.ai', 'escalation.json'), 'utf8'))
  .escalations[0];

async function triageSaysPatchAppliedButTaskBlocked() {
  const dir = triageFixture();
  const evaluation = await new Tier1Liaison(dir, { config: { autoTriageEnabled: true } }).evaluate('esc-1');
  assert.equal(evaluation.autoPatchApplied, true);
  await assert.rejects(withFullDisk(() => finalizeTriage(dir, evaluation)), (err) => {
    assertSaveError(err);
    assert.match(err.message, /The proposed fix was applied, but task task-profile is still blocked/);
    return true;
  });
  assert.equal(readPlan(dir).milestones[0].tasks[0].status, 'blocked');
  assert.equal(escalationOf(dir).status, 'pending_review');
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

async function studioAnswersPlanNotSaved() {
  const dir = tempDir('nativ-save-studio-');
  writePlan(dir, oneMilestone([{ ...TASK, id: 't1', status: 'pending' }]));
  fs.writeFileSync(path.join(dir, '.ai', 'plan_changes.json'), JSON.stringify({ version: '1.0.0', changes: [] }));
  const human = createStudioSession();
  const studio = await startStudioServer({ port: 0, cwd: dir, connections: { dev: null, prod: null }, human });
  try {
    const cookie = cookieOf(human);
    const res = await withFullDisk(() => request(studio.url, 'POST', '/api/pipeline/tasks/action', {
      body: { action: 'block', taskId: 't1', reason: 'waiting' }, cookie,
    }));
    assert.equal(res.status, 500, res.text);
    assert.equal(res.body.code, 'PLAN_NOT_SAVED');
    assert.match(res.body.error, /could not be saved/);
    assert.match(res.body.error, /ENOSPC/);
    const after = await request(studio.url, 'GET', '/api/pipeline/plan-changes?status=all', { cookie });
    assert.equal(after.body.human, true, 'the owner stays signed in');
    assert.equal(readPlan(dir).milestones[0].tasks[0].status, 'pending');
  } finally {
    await studio.close();
  }
}

const git = (dir, ...args) => execFileSync('git', args, { cwd: dir, encoding: 'utf8' });

// A git project with a tracked a.txt, so task start can record its start commit.
function gitProject() {
  const dir = tempDir('nativ-save-callers-git-');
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

const STALE_CLAIM = { ...TASK, id: 'task-2', status: 'in_progress', claimedBy: 'agent-x', claimedAt: STALE };
const CLI_CASES = [
  { label: 'task start', args: ['task', 'start', 'task-1'], milestones: oneMilestone([{ ...TASK }]) },
  { label: 'task block', args: ['task', 'block', 'task-1', '--reason', 'x'], milestones: oneMilestone([{ ...TASK }]) },
  { label: 'task reclaim', args: ['task', 'reclaim', 'task-2'], milestones: oneMilestone([STALE_CLAIM]) },
  {
    label: 'task add',
    args: ['task', 'add', 'Second task', '-m', 'm1', '-f', 'b.txt', '-v', 'node -e "process.exit(0)"'],
    milestones: oneMilestone([{ ...TASK }]),
  },
  {
    label: 'milestone activate',
    args: ['milestone', 'activate', 'm2'],
    milestones: [...oneMilestone([{ ...TASK }]), { id: 'm2', name: 'Two', status: 'pending', tasks: [] }],
  },
];

const stripAnsi = (text) => text.replace(/\x1b\[[0-9;]*m/g, '');

// Runs the real CLI in dir with a full disk for plan saves; the agent identity variables are removed.
function nativFullDisk(dir, args) {
  const env = { ...process.env, NODE_OPTIONS: `--import=${fullDiskUrl}` };
  for (const name of ['NATIV_AGENT_ID', 'NATIV_ROLE', 'NATIV_RUN_ID']) delete env[name];
  const res = spawnSync(process.execPath, [cli, ...args], { cwd: dir, env, encoding: 'utf8', timeout: 60_000 });
  return { code: res.status, text: stripAnsi(`${res.stdout}${res.stderr}`) };
}

const taskEvents = (dir) => readEvents(dir).events.filter((e) => e.kind === 'task').length;

function assertCliRefused(dir, args) {
  const label = args.join(' ');
  const before = fs.readFileSync(planPath(dir));
  const events = taskEvents(dir);
  const res = nativFullDisk(dir, args);
  assert.equal(res.code, 1, `${label}\n${res.text}`);
  assert.match(res.text, /could not be saved/, `${label}\n${res.text}`);
  assert.doesNotMatch(res.text, /^\s*✔/m, `${label}\n${res.text}`);
  assert.ok(fs.readFileSync(planPath(dir)).equals(before), `${label} changed the plan`);
  assert.equal(taskEvents(dir), events, `${label} wrote a task event`);
}

// Each part reports on its own, so one failing caller does not hide the others.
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

await test('the breaker throws on a full disk and leaves the task unblocked', breakerKeepsTaskOpenWhenSaveFails);
await test('triage says the patch was applied but the task is still blocked', triageSaysPatchAppliedButTaskBlocked);
await test('the Studio answers PLAN_NOT_SAVED with the reason and keeps the owner signed in',
  studioAnswersPlanNotSaved);
for (const { label, args, milestones } of CLI_CASES) {
  await test(`${label} refuses on a full disk and changes nothing`, () => {
    const dir = gitProject();
    writePlan(dir, milestones);
    assertCliRefused(dir, args);
  });
}
if (failures) {
  console.error(`${failures} plan save caller check(s) failed`);
  process.exitCode = 1;
} else {
  console.log('Plan save callers tests passed');
}
