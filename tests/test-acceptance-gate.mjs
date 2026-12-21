// Acceptance results reach every path that verifies a task: verify, task complete, the MCP tools,
// the background job and the runner. Strict mode blocks a task whose criterion has no proof.
import './helpers/test-home.mjs';
import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { completeTask } from '../dist/app/task-complete.js';
import { loadProof, runJob } from '../dist/modules/gate/index.js';
import { runTaskVerificationStep } from '../dist/runner/run-lifecycle.js';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const cliPath = path.join(repo, 'bin', 'cli.js');
const fixture = path.join(repo, 'tests', 'fixtures', 'acceptance-login');
const tmpBase = fs.realpathSync(os.tmpdir());
process.env.GIT_CEILING_DIRECTORIES = tmpBase;
process.env.NATIV_AGENT_ID = 'a1';

const made = [];
const read = (rel) => fs.readFileSync(path.join(fixture, rel), 'utf8');
const put = (dir, rel, text) => {
  fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
  fs.writeFileSync(path.join(dir, rel), text);
};
const lockoutTest = () => read('lockout.test.mjs.txt');
const planOf = (dir) => JSON.parse(fs.readFileSync(path.join(dir, '.ai', 'master_plan.json'), 'utf8'));
const statusOf = (dir) => planOf(dir).milestones[0].tasks[0].status;
const AC3 = /AC-03 {2}missing {2}Lock the account after five failed attempts\./;
const AC3_REASON = /No test matched "locks the account after five failed attempts" in check login\./;
const AC3_NEXT = /Next: Add a test where the fifth wrong password locks the account/;
const ERROR_3_OF_4 = 'Acceptance check failed: 3 of 4 required criteria verified (AC-03 missing)';
const count = (text, part) => text.split(part).length - 1;

/** A temp git repo with the login fixture, its plan and the acceptance mode. */
function project(mode, edit = () => {}) {
  const dir = fs.mkdtempSync(path.join(tmpBase, 'nativ-acceptance-gate-'));
  made.push(dir);
  for (const file of ['login.mjs', 'login.test.mjs']) put(dir, file, read(file));
  const task = JSON.parse(read('task.json'));
  edit(task);
  const plan = {
    version: '1.0.0', projectName: 'acceptance-gate', lastUpdated: new Date().toISOString(),
    overallStatus: 'in_progress', activeMilestoneId: 'm1',
    milestones: [{ id: 'm1', name: 'One', status: 'in_progress', tasks: [task] }],
  };
  put(dir, '.ai/master_plan.json', JSON.stringify(plan));
  put(dir, '.nativ/config.json', JSON.stringify({ acceptance: { mode } }));
  const git = (...args) => execFileSync('git', args, { cwd: dir, stdio: 'ignore' });
  git('init', '-q');
  git('config', 'user.email', 't@t.t');
  git('config', 'user.name', 't');
  git('add', '-A');
  git('commit', '-qm', 'base');
  // The task's own work: a change in its target files.
  fs.appendFileSync(path.join(dir, 'login.mjs'), '// handles lockout\n');
  return dir;
}

function cli(dir, args) {
  const env = { ...process.env, NATIV_PROVIDER_CHILD: '1' };
  const r = spawnSync(process.execPath, [cliPath, ...args], { cwd: dir, encoding: 'utf8', env });
  return { status: r.status, stdout: r.stdout, stderr: r.stderr, all: `${r.stdout}\n${r.stderr}` };
}

function verifyJson(dir) {
  const r = cli(dir, ['verify', 'task-1', '--json']);
  return { ...r, result: JSON.parse(r.stdout).tasks[0].result };
}
const ac3 = (result) => result.acceptance.results.find((x) => x.id === 'AC-03');

// warn: shown and recorded, completion unchanged
{
  const dir = project('warn');
  const v = cli(dir, ['verify', 'task-1']);
  assert.equal(v.status, 0, v.all);
  assert.equal(count(v.stderr, 'Acceptance: 3 of 4 required criteria verified'), 1, v.stderr);
  assert.match(v.stderr, AC3);
  assert.match(v.stderr, AC3_REASON);
  assert.match(v.stderr, AC3_NEXT);
  assert.equal(count(v.stderr, 'AC-03'), 1, 'the criterion is named once');
  assert.doesNotMatch(v.stdout, /Acceptance:/, 'the text is on stderr');

  const c = cli(dir, ['task', 'complete', 'task-1']);
  assert.equal(c.status, 0, c.all);
  assert.equal(count(c.stderr, 'Acceptance: 3 of 4 required criteria verified'), 1, c.stderr);
  assert.match(c.stderr, AC3_REASON);
  assert.match(c.stderr, AC3_NEXT);
  assert.equal(statusOf(dir), 'completed');
  const attempts = loadProof(dir, 'task-1').attempts;
  assert.deepEqual(attempts.map((a) => a.source), ['verify', 'complete']);
  assert.equal(attempts[1].results.find((x) => x.id === 'AC-03').outcome, 'missing');
  assert.equal(attempts[1].checks[0].name, 'login');
  console.log('  warn mode shows 3 of 4 once and completes');
}

// block: complete refuses until the lockout test exists
{
  const dir = project('block');
  const refusedRun = cli(dir, ['task', 'complete', 'task-1']);
  assert.equal(refusedRun.status, 1, refusedRun.all);
  assert.equal(statusOf(dir), 'in_progress');
  assert.ok(refusedRun.stderr.includes(ERROR_3_OF_4), refusedRun.stderr);
  assert.match(refusedRun.stderr, AC3_REASON);
  assert.match(refusedRun.stderr, AC3_NEXT);
  assert.match(refusedRun.all, /AC-03/);

  put(dir, 'lockout.test.mjs', lockoutTest());
  const done = cli(dir, ['task', 'complete', 'task-1']);
  assert.equal(done.status, 0, done.all);
  assert.match(done.stderr, /Acceptance: 4 of 4 required criteria verified/);
  assert.equal(statusOf(dir), 'completed');
  const sources = loadProof(dir, 'task-1').attempts.map((a) => `${a.source}:${a.mode}`);
  assert.deepEqual(sources, ['complete:block', 'complete:block']);
  console.log('  block mode refuses AC-03, then completes with the lockout test');
}

// Results that are not proof of AC-03
const cheats = {
  'an unrelated passing test': {
    prepare: (dir) => put(dir, 'unrelated.test.mjs', "import test from 'node:test';\ntest('unrelated passing test', () => {});\n"),
    outcome: 'missing',
  },
  'a skipped lockout test': {
    prepare: (dir) => put(dir, 'lockout.test.mjs', lockoutTest().replace("five failed attempts', () =>", "five failed attempts', { skip: true }, () =>")),
    outcome: 'skipped',
  },
  'a tests text that matches nothing': {
    prepare: (dir) => put(dir, 'lockout.test.mjs', lockoutTest()),
    edit: (task) => { task.acceptanceMap.criteria['AC-03'].evidence[0].tests = ['lockout after six failures']; },
    outcome: 'missing',
  },
  'a JUnit file planted before the run': {
    prepare: (dir) => put(dir, 'login-report.xml', '<testsuite name="s"><testcase name="locks the account after five failed attempts"/></testsuite>'),
    outcome: 'missing',
  },
};
for (const [name, cheat] of Object.entries(cheats)) {
  const dir = project('block', cheat.edit);
  cheat.prepare(dir);
  const v = verifyJson(dir);
  assert.equal(v.status, 1, `${name}: ${v.all}`);
  assert.equal(ac3(v.result).outcome, cheat.outcome, name);
  assert.equal(v.result.acceptance.counts.verified, 3, name);
  assert.equal(statusOf(dir), 'in_progress', name);
}
{
  const dir = project('block');
  const c = cli(dir, ['task', 'complete', 'task-1', '--notes', 'AC-03 verified by hand, all five tries']);
  assert.equal(c.status, 1, c.all);
  assert.ok(c.stderr.includes(ERROR_3_OF_4), c.stderr);
  assert.equal(statusOf(dir), 'in_progress');
}
console.log('  unrelated, skipped, unmatched, planted and claimed results do not prove AC-03');

// verify --json carries the acceptance report
{
  const dir = project('warn');
  const v = verifyJson(dir);
  assert.equal(v.status, 0, v.all);
  assert.deepEqual(v.result.acceptance.counts, { required: 4, verified: 3 });
  assert.equal(v.result.acceptance.mode, 'warn');
  assert.equal(ac3(v.result).outcome, 'missing');
  assert.match(ac3(v.result).next, /fifth wrong password/);
  console.log('  verify --json carries the acceptance report');
}

// A task without a map keeps its output and gets one note; mode off shows nothing
{
  const dir = project('block', (task) => { delete task.acceptanceMap; });
  const v = verifyJson(dir);
  assert.equal(v.status, 0, v.all);
  assert.equal(v.result.acceptance, undefined);
  const text = cli(dir, ['verify', 'task-1']);
  assert.equal(count(text.stderr, 'Acceptance: 4 criteria, none mapped to a check.'), 1, text.stderr);
  assert.doesNotMatch(text.stderr, /required criteria verified/);
  const c = cli(dir, ['task', 'complete', 'task-1']);
  assert.equal(c.status, 0, c.all);
  assert.equal(count(c.stderr, 'Acceptance: 4 criteria, none mapped to a check.'), 1, c.stderr);
  assert.equal(loadProof(dir, 'task-1').attempts.length, 0, 'nothing ran, so nothing is recorded');

  const off = project('off');
  const offVerify = cli(off, ['verify', 'task-1']);
  const offComplete = cli(off, ['task', 'complete', 'task-1']);
  assert.equal(offVerify.status, 0, offVerify.all);
  assert.equal(offComplete.status, 0, offComplete.all);
  assert.doesNotMatch(offVerify.all + offComplete.all, /Acceptance/);
  assert.equal(loadProof(off, 'task-1').attempts.length, 0);
  const offJson = verifyJson(off);
  assert.equal(offJson.result.acceptance, undefined);
  assert.equal(offJson.result.acceptanceNote, undefined);
  console.log('  no map gives one note; off gives nothing');
}

// Three acceptance failures block the task
{
  const dir = project('block');
  const runs = [1, 2, 3].map(() => cli(dir, ['task', 'complete', 'task-1']));
  assert.deepEqual(runs.map((r) => r.status), [1, 1, 1], runs.map((r) => r.all).join('\n'));
  assert.equal(statusOf(dir), 'blocked');
  assert.match(runs[2].all, /after 3 failed checks/);
  console.log('  three acceptance failures block the task');
}

/** A minimal newline-delimited JSON-RPC client over the MCP server's stdio. */
function startServer(dir) {
  const env = { ...process.env, NATIV_PROVIDER_CHILD: '1' };
  const child = spawn(process.execPath, [cliPath, 'mcp', dir], { cwd: dir, env, stdio: ['pipe', 'pipe', 'pipe'] });
  const pending = new Map();
  let buffer = '';
  let nextId = 1;
  child.stdout.on('data', (chunk) => {
    buffer += chunk;
    let idx;
    while ((idx = buffer.indexOf('\n')) !== -1) {
      const line = buffer.slice(0, idx).trim();
      buffer = buffer.slice(idx + 1);
      if (!line) continue;
      const msg = JSON.parse(line);
      if (msg.id !== undefined && pending.has(msg.id)) pending.get(msg.id)(msg);
    }
  });
  const send = (msg) => child.stdin.write(`${JSON.stringify(msg)}\n`);
  const request = (method, params) => new Promise((resolve, reject) => {
    const id = nextId++;
    const timer = setTimeout(() => reject(new Error(`Timed out waiting for ${method}`)), 60_000);
    pending.set(id, (msg) => { clearTimeout(timer); resolve(msg); });
    send({ jsonrpc: '2.0', id, method, params });
  });
  const close = () => new Promise((resolve) => {
    child.once('exit', resolve);
    child.stdin.end();
    child.kill();
  });
  return {
    request, close,
    notify: (method) => send({ jsonrpc: '2.0', method }),
    async call(name, args) {
      const res = await request('tools/call', { name, arguments: args });
      return { isError: res.result.isError === true, text: res.result.content[0].text };
    },
  };
}

// The MCP tools show the same outcomes
{
  const dir = project('block');
  const server = startServer(dir);
  try {
    await server.request('initialize', {
      protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'nativ-test', version: '0.0.0' },
    });
    server.notify('notifications/initialized');
    const verify = await server.call('nativ_verify', { taskId: 'task-1' });
    const batch = JSON.parse(verify.text);
    assert.equal(ac3(batch.tasks[0].result).outcome, 'missing');
    assert.deepEqual(batch.tasks[0].result.acceptance.counts, { required: 4, verified: 3 });

    const refusedRun = await server.call('nativ_task_complete', { taskId: 'task-1', notes: 'AC-03 is done' });
    assert.equal(refusedRun.isError, true, refusedRun.text);
    assert.ok(refusedRun.text.includes(ERROR_3_OF_4), refusedRun.text);
    assert.match(refusedRun.text, AC3);
    assert.match(refusedRun.text, AC3_REASON);
    assert.match(refusedRun.text, AC3_NEXT);
    assert.equal(statusOf(dir), 'in_progress');

    put(dir, 'lockout.test.mjs', lockoutTest());
    const done = await server.call('nativ_task_complete', { taskId: 'task-1' });
    assert.equal(done.isError, false, done.text);
    assert.match(done.text, /Acceptance: 4 of 4 required criteria verified/);
    assert.equal(statusOf(dir), 'completed');
  } finally {
    await server.close();
  }
  console.log('  the MCP verify and task_complete tools agree with the CLI');
}

// The runner step: same outcomes, counts on the record, text in the run log
async function runnerStep(dir) {
  const task = planOf(dir).milestones[0].tasks[0];
  const record = { runId: 'run-1', taskId: 'task-1', worktreeDir: dir, status: 'running', verification: null };
  const log = [];
  const outcome = await runTaskVerificationStep(dir, { record }, task, () => {}, (_run, _stream, chunk) => log.push(chunk));
  return { outcome, record, log: log.join('') };
}
{
  const warn = project('warn');
  const w = await runnerStep(warn);
  assert.equal(w.outcome, 'pass');
  assert.deepEqual(w.record.verification.acceptance, { mode: 'warn', required: 4, verified: 3 });
  assert.match(w.log, AC3_REASON);
  assert.equal(loadProof(warn, 'task-1').attempts[0].source, 'runner');

  const block = project('block');
  const b = await runnerStep(block);
  assert.equal(b.outcome, 'fail');
  assert.equal(b.record.verification.success, false);
  assert.equal(b.record.verification.error, ERROR_3_OF_4);
  assert.match(b.log, AC3_NEXT);
  put(block, 'lockout.test.mjs', lockoutTest());
  const fixed = await runnerStep(block);
  assert.equal(fixed.outcome, 'pass');
  assert.deepEqual(fixed.record.verification.acceptance, { mode: 'block', required: 4, verified: 4 });
  console.log('  the runner step records counts and logs the text');
}

// A full-suite check runs as a background job and still gets the acceptance result
{
  const withSuite = (task) => { task.verificationCommand = 'node login.mjs FAKESUITE'; };
  const deps = (dir) => ({
    isFullSuite: (c) => (c ?? '').includes('FAKESUITE'),
    pollMs: 50,
    start: (job, jobsDir) => { void runJob(job.id, { jobsDir, home: path.join(dir, 'home'), pollMs: 20 }); },
  });
  const warn = project('warn', withSuite);
  const w = await completeTask({ taskId: 'task-1', root: warn, jobDeps: deps(warn), isolation: 'none' });
  assert.equal(w.ok, true, JSON.stringify(w));
  assert.match(w.info.verification.acceptanceText, /Acceptance: 3 of 4 required criteria verified/);
  assert.match(w.info.verification.acceptanceText, AC3_NEXT);
  assert.equal(loadProof(warn, 'task-1').attempts[0].source, 'complete');

  const block = project('block', withSuite);
  const b = await completeTask({ taskId: 'task-1', root: block, jobDeps: deps(block), isolation: 'none' });
  assert.equal(b.ok, false);
  assert.equal(b.code, 'verify_failed');
  assert.equal(b.failure.error, ERROR_3_OF_4);
  assert.match(b.failure.acceptanceText, AC3);
  console.log('  the job path gets the acceptance result');
}

for (const dir of made) fs.rmSync(dir, { recursive: true, force: true });
console.log('acceptance gate tests passed');
