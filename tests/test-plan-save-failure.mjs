// A plan save that fails (full disk, I/O error) must throw and leave the plan as it was, never report success.
import './helpers/test-home.mjs';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { PlanSaveError, withPlanLock, withPlanLockSync } from '../dist/core/lock-manager.js';
import { archiveMilestones } from '../dist/core/milestone-archive.js';
import { readEvents } from '../dist/core/activity/event-log.js';
import { loadLedger } from '../dist/core/task-ledger.js';

console.log('--- Plan save failure ---');
const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const cli = path.join(repo, 'bin', 'cli.js');
const fullDiskUrl = pathToFileURL(path.join(repo, 'tests', 'helpers', 'full-disk.mjs')).href;
const PLAN_TEMP = /^master_plan\.json\..+\.tmp$/;
const dirs = [];
process.on('exit', () => {
  for (const dir of dirs) fs.rmSync(dir, { recursive: true, force: true });
});

const DISK_FAILURES = [
  {
    label: 'a full disk fails the write', method: 'writeFileSync', code: 'ENOSPC',
    text: 'ENOSPC: no space left on device, write',
  },
  {
    label: 'an I/O error fails the rename', method: 'renameSync', code: 'EIO', text: 'EIO: i/o error, rename',
  },
];

// Makes fs fail for plan temp files only; the returned function puts the real method back.
function failPlanTemp({ method, code, text }) {
  const real = fs[method];
  fs[method] = function failing(file, ...rest) {
    if (!PLAN_TEMP.test(path.basename(String(file)))) return real.call(this, file, ...rest);
    throw Object.assign(new Error(text), { code });
  };
  return () => {
    fs[method] = real;
  };
}

function tempDir(prefix) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
  dirs.push(dir);
  return dir;
}

const plainPlan = () => ({
  version: '1.0.0', projectName: 'save-failure', overallStatus: 'pending', activeMilestoneId: 'm1',
  lastUpdated: '2026-01-01T00:00:00.000Z', milestones: [{ id: 'm1', name: 'One', status: 'pending', tasks: [] }],
});

function lockFixture() {
  const dir = tempDir('nativ-plan-lock-');
  const planPath = path.join(dir, '.ai', 'master_plan.json');
  fs.mkdirSync(path.dirname(planPath));
  fs.writeFileSync(planPath, JSON.stringify(plainPlan(), null, 2));
  return planPath;
}

const renameProject = (plan) => {
  plan.projectName = 'renamed';
};

// The sync flavour is wrapped in an async function so both reject the same way.
const LOCKS = {
  async: (planPath) => withPlanLock(planPath, renameProject),
  sync: async (planPath) => withPlanLockSync(planPath, renameProject),
};

const leftovers = (planPath) => fs.readdirSync(path.dirname(planPath))
  .filter((name) => name.endsWith('.tmp') || name.endsWith('.lock'));

function assertSaveError(err, failure) {
  assert.ok(err instanceof PlanSaveError, `expected PlanSaveError, got ${err}`);
  assert.equal(err.name, 'PlanSaveError');
  assert.match(err.message, /could not be saved/);
  assert.ok(err.message.includes(failure.text), err.message);
  assert.equal(err.cause.code, failure.code);
  return true;
}

async function assertFailedSave(mode, failure) {
  const planPath = lockFixture();
  const before = fs.readFileSync(planPath);
  const restore = failPlanTemp(failure);
  try {
    await assert.rejects(LOCKS[mode](planPath), (err) => assertSaveError(err, failure));
  } finally {
    restore();
  }
  assert.ok(fs.readFileSync(planPath).equals(before), 'the plan file changed');
  assert.equal(fs.existsSync(`${planPath}.lock`), false);
  assert.deepEqual(leftovers(planPath), []);
  await LOCKS[mode](planPath);
  assert.equal(JSON.parse(fs.readFileSync(planPath, 'utf8')).projectName, 'renamed');
}

async function assertAbortedChangeIsQuiet() {
  const planPath = lockFixture();
  const before = fs.readFileSync(planPath);
  const restore = failPlanTemp(DISK_FAILURES[0]);
  try {
    await assert.doesNotReject(withPlanLock(planPath, (_plan, ctx) => ctx.abort()));
    assert.doesNotThrow(() => withPlanLockSync(planPath, (_plan, ctx) => ctx.abort()));
  } finally {
    restore();
  }
  assert.ok(fs.readFileSync(planPath).equals(before), 'the plan file changed');
  assert.deepEqual(leftovers(planPath), []);
}

function git(dir, ...args) {
  execFileSync('git', args, { cwd: dir, encoding: 'utf8' });
}

// A git project with a tracked a.txt and extra tracked files; .ai and .nativ are ignored like a real project.
function gitProject(extraFiles = {}) {
  const dir = tempDir('nativ-plan-save-git-');
  git(dir, 'init', '-q');
  git(dir, 'config', 'user.email', 't@example.com');
  git(dir, 'config', 'user.name', 'T');
  git(dir, 'config', 'commit.gpgsign', 'false');
  fs.writeFileSync(path.join(dir, '.gitignore'), '.ai/\n.nativ/\n');
  fs.writeFileSync(path.join(dir, 'a.txt'), 'v0\n');
  for (const [name, text] of Object.entries(extraFiles)) fs.writeFileSync(path.join(dir, name), text);
  git(dir, 'add', '-A');
  git(dir, 'commit', '-qm', 'init');
  return dir;
}

function writePlan(dir, plan) {
  fs.mkdirSync(path.join(dir, '.ai'), { recursive: true });
  fs.writeFileSync(path.join(dir, '.ai', 'master_plan.json'), JSON.stringify(plan, null, 2));
}

const TASK = {
  id: 'task-1', title: 'Change a.txt', description: 'Edit a.txt', assignedSubagent: 'backend',
  dependencies: [], targetFiles: ['a.txt'], status: 'pending',
  verificationCommand: 'node -e "process.exit(0)"', notes: '',
};

// Runs the real CLI in dir; the full-disk helper is loaded only when asked, and nativ identity variables are removed.
function nativ(dir, args, { fullDisk = false } = {}) {
  const env = { ...process.env };
  for (const name of ['NATIV_AGENT_ID', 'NATIV_ROLE', 'NATIV_RUN_ID']) delete env[name];
  if (fullDisk) env.NODE_OPTIONS = `--import=${fullDiskUrl}`;
  const res = spawnSync(process.execPath, [cli, ...args], { cwd: dir, env, encoding: 'utf8', timeout: 60_000 });
  return { code: res.status, stdout: res.stdout, stderr: res.stderr };
}

const readTask = (dir) => JSON.parse(
  fs.readFileSync(path.join(dir, '.ai', 'master_plan.json'), 'utf8'),
).milestones[0].tasks[0];
const completeEvents = (dir) => readEvents(dir).events
  .filter((e) => e.kind === 'task' && e.data?.action === 'complete');

function completeFixture() {
  const dir = gitProject();
  writePlan(dir, {
    version: '1.0.0', projectName: 'save-failure', overallStatus: 'pending', activeMilestoneId: 'm1',
    lastUpdated: '2026-01-01T00:00:00.000Z', milestones: [{ id: 'm1', name: 'One', status: 'pending', tasks: [TASK] }],
  });
  assert.equal(nativ(dir, ['task', 'start', 'task-1']).code, 0);
  fs.writeFileSync(path.join(dir, 'a.txt'), 'v1\n');
  return dir;
}

function assertCompleteRefused(dir, baselineRef) {
  const res = nativ(dir, ['task', 'complete', 'task-1'], { fullDisk: true });
  assert.equal(res.code, 1, res.stdout + res.stderr);
  assert.match(res.stderr, /could not be saved/);
  assert.match(res.stderr, /ENOSPC/);
  assert.doesNotMatch(res.stderr, /\n\s+at /);
  assert.doesNotMatch(res.stdout, /successfully marked/);
  assert.equal(readTask(dir).status, 'in_progress');
  assert.deepEqual(completeEvents(dir), []);
  const entry = loadLedger(dir)['task-1'];
  assert.equal(entry.baselineRef, baselineRef);
  assert.equal(entry.verifyFailures ?? 0, 0);
  assert.equal(entry.consecutiveFailures, 0);
}

function assertCompletes(dir) {
  const res = nativ(dir, ['task', 'complete', 'task-1']);
  assert.equal(res.code, 0, res.stdout + res.stderr);
  assert.match(res.stdout, /successfully marked/);
  assert.equal(readTask(dir).status, 'completed');
  assert.equal(completeEvents(dir).length, 1);
  assert.equal(loadLedger(dir)['task-1']?.baselineRef, undefined);
}

function completeOnFullDisk() {
  const dir = completeFixture();
  const baselineRef = loadLedger(dir)['task-1'].baselineRef;
  assert.match(baselineRef, /^[0-9a-f]{40}$/);
  assertCompleteRefused(dir, baselineRef);
  assertCompletes(dir);
}

const ARCHIVE_REQUEST = { ids: ['m1'], summaries: { m1: 'done' }, check: 'node pass.cjs' };

function archiveFixture() {
  const dir = gitProject({ 'pass.cjs': 'process.exit(0)\n' });
  const done = { ...TASK, id: 'task-01', status: 'completed', verificationCommand: 'none', targetFiles: [] };
  const open = { ...TASK, id: 'task-02', status: 'pending', verificationCommand: 'none', targetFiles: [] };
  writePlan(dir, {
    version: '1.0.0', projectName: 'archive-failure', overallStatus: 'in_progress', activeMilestoneId: 'm2',
    lastUpdated: '2026-01-01T00:00:00.000Z',
    milestones: [
      { id: 'm1', name: 'One', status: 'completed', tasks: [done] },
      { id: 'm2', name: 'Two', status: 'pending', tasks: [open] },
    ],
  });
  return dir;
}

async function archiveRefusesPlanSave() {
  const dir = archiveFixture();
  const planPath = path.join(dir, '.ai', 'master_plan.json');
  const before = fs.readFileSync(planPath);
  const restore = failPlanTemp(DISK_FAILURES[0]);
  try {
    await assert.rejects(archiveMilestones(dir, ARCHIVE_REQUEST), /plan is unchanged/);
  } finally {
    restore();
  }
  assert.ok(fs.readFileSync(planPath).equals(before), 'the plan file changed');
  assert.equal(fs.existsSync(path.join(dir, '.ai', 'archive', 'm1.json')), false);
}

for (const mode of Object.keys(LOCKS)) {
  for (const failure of DISK_FAILURES) {
    await assertFailedSave(mode, failure);
    console.log(`  ok ${mode} lock throws when ${failure.label}, and works after`);
  }
}
await assertAbortedChangeIsQuiet();
console.log('  ok an aborted change writes nothing and does not throw');
completeOnFullDisk();
console.log('  ok task complete refuses on a full disk and completes after');
await archiveRefusesPlanSave();
console.log('  ok milestone archive keeps the plan when the save fails');
console.log('Plan save failure tests passed');
