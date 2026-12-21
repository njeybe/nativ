// Review decisions and proofs shown to reviewers: who may decide a review criterion, when a proof or a
// decision goes stale, and what the evidence pack and task show list.
import './helpers/test-home.mjs';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildEvidence, renderEvidenceMarkdown } from '../dist/app/evidence.js';
import { addVerdict } from '../dist/app/finding.js';
import { showTask } from '../dist/app/task-read.js';
import { currentProof } from '../dist/core/acceptance/proof-view.js';
import { resolveState, statePath } from '../dist/modules/state/index.js';
import { loadProof } from '../dist/modules/gate/index.js';
import { readEvents } from '../dist/modules/insights/index.js';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const cliPath = path.join(repo, 'bin', 'cli.js');
const fixture = path.join(repo, 'tests', 'fixtures', 'acceptance-login');
const tmpBase = fs.realpathSync(os.tmpdir());
process.env.GIT_CEILING_DIRECTORIES = tmpBase;
process.env.NATIV_AGENT_ID = 'a1';
for (const name of ['NATIV_ROLE', 'NATIV_RUN_ID', 'NATIV_TASK_ID']) delete process.env[name];

const made = [];
const read = (rel) => fs.readFileSync(path.join(fixture, rel), 'utf8');
const put = (dir, rel, text) => {
  fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
  fs.writeFileSync(path.join(dir, rel), text);
};
const planFile = (dir) => path.join(dir, '.ai', 'master_plan.json');
const readPlan = (dir) => JSON.parse(fs.readFileSync(planFile(dir), 'utf8'));
const editTask = (dir, change) => {
  const plan = readPlan(dir);
  change(plan.milestones[0].tasks[0]);
  fs.writeFileSync(planFile(dir), JSON.stringify(plan));
};
const SECRET = 'sk-abcdefghijklmnopqrstuvwx123456';
const NOT_DECIDER = 'Only the verifier, the project manager or the owner decides a review criterion.';

/** A temp git repo with the login fixture; AC-04 is a review criterion. */
function project(edit = () => {}) {
  const dir = fs.mkdtempSync(path.join(tmpBase, 'nativ-acceptance-review-'));
  made.push(dir);
  for (const file of ['login.mjs', 'login.test.mjs']) put(dir, file, read(file));
  put(dir, 'lockout.test.mjs', read('lockout.test.mjs.txt'));
  const task = JSON.parse(read('task.json'));
  task.acceptanceMap.criteria['AC-04'] = { review: 'The session feels right.' };
  edit(task);
  const plan = {
    version: '1.0.0', projectName: 'acceptance-review', lastUpdated: new Date().toISOString(),
    overallStatus: 'in_progress', activeMilestoneId: 'm1',
    milestones: [{ id: 'm1', name: 'One', status: 'in_progress', tasks: [task] }],
  };
  put(dir, '.ai/master_plan.json', JSON.stringify(plan));
  put(dir, '.nativ/config.json', JSON.stringify({ acceptance: { mode: 'warn' } }));
  const git = (...args) => execFileSync('git', args, { cwd: dir, stdio: 'ignore' });
  git('init', '-q');
  git('config', 'user.email', 't@t.t');
  git('config', 'user.name', 't');
  git('add', '-A');
  git('commit', '-qm', 'base');
  fs.appendFileSync(path.join(dir, 'login.mjs'), '// handles lockout\n');
  return dir;
}

function cli(dir, args) {
  const env = { ...process.env, NATIV_PROVIDER_CHILD: '1' };
  const r = spawnSync(process.execPath, [cliPath, ...args], { cwd: dir, encoding: 'utf8', env });
  return { status: r.status, stdout: r.stdout, stderr: r.stderr, all: `${r.stdout}\n${r.stderr}` };
}
const verify = (dir) => cli(dir, ['verify', 'task-1', '--json']);

function asRole(role, run) {
  const saved = { ...process.env };
  if (role) process.env.NATIV_ROLE = role;
  try {
    return run();
  } finally {
    for (const name of ['NATIV_ROLE', 'NATIV_RUN_ID', 'NATIV_TASK_ID']) {
      if (saved[name] === undefined) delete process.env[name];
      else process.env[name] = saved[name];
    }
  }
}
const decide = (dir, role, extra = {}) => asRole(role, () => addVerdict({
  dir, taskId: 'task-1', criterion: 'AC-04', result: 'pass', ...extra,
}));
const evidenceOf = async (dir) => {
  const res = await buildEvidence({ dir, ids: ['task-1'] });
  assert.equal(res.ok, true, JSON.stringify(res));
  return res.pack;
};
const outcomes = async (dir) => {
  const pack = await evidenceOf(dir);
  return Object.fromEntries(pack.tasks[0].criteria.map((c) => [c.id, c.outcome]));
};

// A review criterion stays review in verify, complete and evidence until it is decided
{
  const dir = project();
  const v = verify(dir);
  const results = JSON.parse(v.stdout).tasks[0].result.acceptance.results;
  assert.equal(results.find((r) => r.id === 'AC-04').outcome, 'review');
  assert.match(v.stdout, /Waiting for a reviewer/);
  const c = cli(dir, ['task', 'complete', 'task-1']);
  assert.equal(c.status, 0, c.all);
  assert.match(c.stderr, /AC-04 {2}review/);
  const pack = await evidenceOf(dir);
  const crit = pack.tasks[0].criteria;
  assert.equal(crit[0].id, 'AC-04', 'the review criterion is a gap, so it comes first');
  assert.equal(crit[0].outcome, 'review');
  assert.equal(pack.version, 2);
  assert.ok(pack.tasks[0].acceptanceCriteria.length === 4, 'the old field stays');
  assert.deepEqual(Object.keys(crit[0]).sort(), ['at', 'cases', 'checks', 'id', 'outcome', 'reason', 'stale', 'text']);
  console.log('  a review criterion stays review in verify, complete and evidence');
}

// The verifier, the PM and a person can decide; a worker and a runner child cannot
{
  for (const role of ['verifier', 'pm', undefined]) {
    const dir = project();
    verify(dir);
    const res = decide(dir, role, { note: 'Looks fine.' });
    assert.equal(res.ok, true, JSON.stringify(res));
    const review = loadProof(dir, 'task-1').reviews[0];
    assert.equal(review.id, 'AC-04');
    assert.equal(review.by, role ?? 'owner');
    assert.equal(review.note, 'Looks fine.');
    assert.equal((await outcomes(dir))['AC-04'], 'passed');
    const event = readEvents(dir).events.filter((e) => e.kind === 'verdict').pop();
    assert.equal(event.data.criterion, 'AC-04');
    assert.equal(event.data.result, 'pass');
  }
  for (const role of ['worker', 'backend']) {
    const dir = project();
    verify(dir);
    const res = decide(dir, role);
    assert.equal(res.ok, false);
    assert.equal(res.reason, NOT_DECIDER);
    assert.equal(loadProof(dir, 'task-1').reviews.length, 0, 'nothing is written');
  }
  const dir = project();
  verify(dir);
  for (const name of ['NATIV_RUN_ID', 'NATIV_TASK_ID']) {
    process.env[name] = 'x';
    const res = decide(dir, undefined);
    delete process.env[name];
    assert.equal(res.reason, NOT_DECIDER);
  }
  assert.equal(loadProof(dir, 'task-1').reviews.length, 0);
  assert.equal(readEvents(dir).events.filter((e) => e.kind === 'verdict').length, 0);
  const taskVerdict = asRole('verifier', () => addVerdict({ dir, taskId: 'task-1', result: 'pass' }));
  assert.equal(taskVerdict.ok, true, JSON.stringify(taskVerdict));
  const last = readEvents(dir).events.filter((e) => e.kind === 'verdict').pop();
  assert.equal('criterion' in last.data, false, 'a task verdict carries no criterion');
  const notReview = asRole('verifier', () => addVerdict({
    dir, taskId: 'task-1', criterion: 'AC-01', result: 'pass',
  }));
  assert.equal(notReview.ok, false);
  assert.match(notReview.reason, /not a review criterion/);
  console.log('  the verifier, the PM and a person decide; a worker and a runner child are refused');
}

// A decision is stale after a target file changes; the note is cleaned and redacted
{
  const dir = project();
  verify(dir);
  const long = `${SECRET} ${'x'.repeat(400)}`;
  assert.equal(decide(dir, 'pm', { note: long }).ok, true);
  const review = loadProof(dir, 'task-1').reviews[0];
  assert.ok(review.note.length <= 300);
  assert.ok(!review.note.includes(SECRET));
  assert.equal((await outcomes(dir))['AC-04'], 'passed');
  fs.appendFileSync(path.join(dir, 'login.mjs'), '// changed after the decision\n');
  const pack = await evidenceOf(dir);
  const ac4 = pack.tasks[0].criteria.find((c) => c.id === 'AC-04');
  assert.equal(ac4.outcome, 'stale');
  assert.equal(ac4.stale, true);
  assert.equal(asRole('pm', () => addVerdict({
    dir, taskId: 'task-1', criterion: 'AC-04', result: 'fail',
  })).ok, true);
  assert.equal((await outcomes(dir))['AC-04'], 'failed');
  console.log('  a decision goes stale when a target file changes');
}

// A passed proof goes stale when its code, check, text or map changes; reordering keeps it
{
  const cases = {
    'a target file': (dir) => fs.appendFileSync(path.join(dir, 'login.mjs'), '// more\n'),
    'a check file': (dir) => fs.appendFileSync(path.join(dir, 'login.test.mjs'), '// more\n'),
    'the criterion text': (dir) => editTask(dir, (t) => {
      t.acceptanceCriteria[0] = 'AC-01: A valid login is accepted at once';
    }),
    'the map': (dir) => editTask(dir, (t) => { t.acceptanceMap.criteria['AC-01'].hint = 'New hint.'; }),
  };
  for (const [name, change] of Object.entries(cases)) {
    const dir = project();
    verify(dir);
    assert.equal((await outcomes(dir))['AC-01'], 'passed', name);
    change(dir);
    const pack = await evidenceOf(dir);
    const ac1 = pack.tasks[0].criteria.find((c) => c.id === 'AC-01');
    assert.equal(ac1.outcome, 'stale', name);
    assert.match(ac1.reason, /changed since it ran; verify again/);
  }
  const dir = project();
  verify(dir);
  editTask(dir, (t) => { t.acceptanceCriteria.reverse(); });
  const after = await outcomes(dir);
  assert.equal(after['AC-01'], 'passed');
  assert.equal(after['AC-02'], 'passed');
  console.log('  a passed proof goes stale on code, check, text or map; reordering keeps it');
}

// Evidence lists gaps first and copies no secret from a planted check output
{
  const dir = project();
  const failing = read('lockout.test.mjs.txt')
    .replace("assert.deepEqual(auth.login('ada', 'secret'), { ok: false, reason: 'locked' });",
      `console.log('token ${SECRET}');\n  assert.fail('leaked ${SECRET}');`);
  put(dir, 'lockout.test.mjs', failing);
  verify(dir);
  const pack = await evidenceOf(dir);
  const order = pack.tasks[0].criteria.map((c) => c.outcome);
  assert.deepEqual(order, ['failed', 'failed', 'failed', 'review']);
  const markdown = renderEvidenceMarkdown(pack);
  assert.ok(!markdown.includes(SECRET));
  assert.ok(!JSON.stringify(pack).includes(SECRET));
  assert.ok(markdown.indexOf('AC-04: ') > markdown.indexOf('AC-03: '), 'failed rows come before review');
  console.log('  evidence lists gaps first and copies no secret');
}

// A task without a map lists its criteria as unmapped
{
  const dir = project((task) => { delete task.acceptanceMap; });
  const pack = await evidenceOf(dir);
  assert.deepEqual([...new Set(pack.tasks[0].criteria.map((c) => c.outcome))], ['unmapped']);
  console.log('  a task without a map lists unmapped criteria');
}

// Task show agrees with evidence; earlier attempts stay listed, newest first
{
  const dir = project();
  verify(dir);
  verify(dir);
  const done = cli(dir, ['task', 'complete', 'task-1']);
  assert.equal(done.status, 0, done.all);
  const pack = await evidenceOf(dir);
  const shown = showTask({ root: dir, taskId: 'task-1' });
  assert.equal(shown.ok, true);
  assert.deepEqual(shown.criteria, pack.tasks[0].criteria);
  const json = JSON.parse(cli(dir, ['task', 'show', 'task-1', '--json']).stdout);
  assert.deepEqual(json.criteria, pack.tasks[0].criteria);
  const text = cli(dir, ['task', 'show', 'task-1']).stdout;
  assert.match(text, /AC-04 {2}review/);
  assert.match(text, /AC-01 {2}passed/);
  const proof = currentProof(dir, shown.task);
  assert.deepEqual(proof.earlier.map((a) => a.source), ['verify', 'verify']);
  const saved = loadProof(dir, 'task-1').attempts.slice(0, -1).reverse().map((a) => a.at);
  assert.deepEqual(proof.earlier.map((a) => a.at), saved, 'newest first');
  console.log('  task show agrees with evidence; earlier attempts stay listed');
}

// The test cases that decided each criterion reach evidence and the Markdown; old records still read
{
  const dir = project();
  verify(dir);
  const pack = await evidenceOf(dir);
  const all = pack.tasks[0].criteria.flatMap((c) => c.cases);
  assert.ok(all.some((n) => n.includes('accepts valid credentials')), JSON.stringify(all));
  assert.ok(all.every((n) => n.length <= 200));
  const md = renderEvidenceMarkdown(pack);
  assert.match(md, /Cases: .*accepts valid credentials/);
  const file = path.join(statePath(resolveState(dir), 'proofs'), 'task-1.json');
  const proof = JSON.parse(fs.readFileSync(file, 'utf8'));
  for (const a of proof.attempts) for (const r of a.results) delete r.cases;
  fs.writeFileSync(file, JSON.stringify(proof));
  const old = await evidenceOf(dir);
  assert.ok(old.tasks[0].criteria.every((c) => c.cases.length === 0));
  console.log('  evidence lists the cases that decided each criterion');
}

for (const dir of made) fs.rmSync(dir, { recursive: true, force: true });
console.log('acceptance review tests passed');
