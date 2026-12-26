// Behavior checks: seeds that can be replayed, and regression proofs that must fail on the commit
// the task started from and pass on the current code.
import './helpers/test-home.mjs';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadProof } from '../dist/modules/gate/index.js';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const cliPath = path.join(repo, 'bin', 'cli.js');
const fixture = path.join(repo, 'tests', 'fixtures', 'acceptance-regression');
// A private temp folder, so other checks running in parallel cannot add folders to the leftover check.
const tmpBase = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'nativ-acceptance-tmp-')));
for (const name of ['TMPDIR', 'TEMP', 'TMP']) process.env[name] = tmpBase;
process.on('exit', () => fs.rmSync(tmpBase, { recursive: true, force: true, maxRetries: 5 }));
process.env.GIT_CEILING_DIRECTORIES = tmpBase;
process.env.NATIV_AGENT_ID = 'a1';

const made = [];
const read = (rel) => fs.readFileSync(path.join(fixture, rel), 'utf8');
const put = (dir, rel, text) => {
  fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
  fs.writeFileSync(path.join(dir, rel), text);
};
const REGRESS = 'nativ-regress-';
const leftovers = () => fs.readdirSync(tmpBase).filter((n) => n.startsWith(REGRESS));
const FAILING_SEED = 144; // (144 >>> 3) % 40 === 18, the age the bug gets wrong
const PASSING_SEED = 8;

function cli(dir, args) {
  const env = { ...process.env, NATIV_PROVIDER_CHILD: '1' };
  const r = spawnSync(process.execPath, [cliPath, ...args], { cwd: dir, encoding: 'utf8', env });
  return { status: r.status, stdout: r.stdout, stderr: r.stderr, all: `${r.stdout}\n${r.stderr}` };
}

/** A temp git repo on the buggy commit; `started` records the task's start commit. */
function project({ started, fixed, edit = () => {} }) {
  const dir = fs.mkdtempSync(path.join(tmpBase, 'nativ-acceptance-behavior-'));
  made.push(dir);
  put(dir, 'age.mjs', read('age.mjs.txt'));
  const task = JSON.parse(read('task.json'));
  edit(task);
  const plan = {
    version: '1.0.0', projectName: 'acceptance-behavior', lastUpdated: new Date().toISOString(),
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
  git('commit', '-qm', 'buggy base');
  if (started) {
    const s = cli(dir, ['task', 'start', 'task-1']);
    assert.equal(s.status, 0, s.all);
  }
  if (fixed) put(dir, 'age.mjs', read('age.fixed.mjs.txt'));
  put(dir, 'age.test.mjs', read('age.test.mjs.txt'));
  put(dir, 'seed.test.mjs', read('seed.test.mjs.txt'));
  put(dir, 'noseed.test.mjs', read('noseed.test.mjs.txt'));
  return dir;
}

function verify(dir, ...extra) {
  const r = cli(dir, ['verify', 'task-1', '--json', ...extra]);
  assert.equal(r.status, 0, r.all);
  return JSON.parse(r.stdout).tasks[0].result.acceptance;
}
const criterion = (acceptance, id) => acceptance.results.find((x) => x.id === id);
const checkOf = (acceptance, name) => acceptance.checks.find((c) => c.name === name);

// A seeded check: the seed is recorded, a failure names it, --seed replays the same failure
{
  const dir = project({});
  const first = verify(dir, '--seed', String(FAILING_SEED));
  const ac2 = criterion(first, 'AC-02');
  assert.equal(ac2.outcome, 'failed', JSON.stringify(ac2));
  assert.equal(checkOf(first, 'prop').seed, FAILING_SEED);
  const rerun = `Rerun: NATIV_TEST_SEED=${FAILING_SEED} node --test`;
  assert.ok(ac2.reason.includes(rerun), ac2.reason);
  assert.match(ac2.reason, /age 18/);

  const again = verify(dir, '--seed', String(FAILING_SEED));
  assert.equal(criterion(again, 'AC-02').reason, ac2.reason, 'the same seed fails the same way');
  const proof = loadProof(dir, 'task-1').attempts.at(-1);
  assert.equal(proof.checks.find((c) => c.name === 'prop').seed, FAILING_SEED);

  const other = verify(dir, '--seed', String(PASSING_SEED));
  assert.equal(criterion(other, 'AC-02').outcome, 'passed');
  assert.doesNotMatch(criterion(other, 'AC-02').reason, /Rerun/);

  const random = verify(dir);
  const seed = checkOf(random, 'prop').seed;
  assert.ok(Number.isInteger(seed) && seed >= 1 && seed <= 2147483647, `random seed ${seed}`);
  console.log('  a seeded failure is recorded and --seed reproduces it');
}

// An unseeded check never gets NATIV_TEST_SEED, even with --seed
{
  const dir = project({});
  const acceptance = verify(dir, '--seed', String(FAILING_SEED));
  assert.equal(criterion(acceptance, 'AC-03').outcome, 'passed', JSON.stringify(acceptance.results));
  assert.equal(checkOf(acceptance, 'plain').seed, undefined);
  console.log('  an unseeded check gets no seed');
}

// A bad seed is refused
{
  const dir = project({});
  const r = cli(dir, ['verify', 'task-1', '--seed', '0']);
  assert.notEqual(r.status, 0, r.all);
  assert.match(r.all, /--seed must be a whole number/);
  console.log('  a seed outside 1 to 2147483647 is refused');
}

// Regression proof: the fix and its test pass only because the test fails on the start commit
{
  const before = leftovers();
  const dir = project({ started: true, fixed: true });
  const acceptance = verify(dir);
  const ac1 = criterion(acceptance, 'AC-01');
  assert.equal(ac1.outcome, 'passed', JSON.stringify(ac1));
  assert.match(ac1.reason, /failed before the fix and pass now/);
  const old = checkOf(acceptance, 'age (start commit)');
  assert.ok(old, 'the start commit run is recorded');
  assert.equal(old.failed, 1, JSON.stringify(old));
  assert.equal(checkOf(acceptance, 'age').failed, 0);
  const list = execFileSync('git', ['worktree', 'list', '--porcelain'], { cwd: dir, encoding: 'utf8' });
  assert.equal(list.split('\n').filter((l) => l.startsWith('worktree ')).length, 1, list);
  assert.deepEqual(leftovers().filter((n) => !before.includes(n)), [], 'no temp folder is left');
  console.log('  a fix with its test passes as a regression proof, and no worktree is left');
}

// A test that passes without the fix proves nothing
{
  const dir = project({
    started: true,
    fixed: true,
    edit: (task) => {
      task.acceptanceMap.criteria['AC-01'].evidence[0].tests = ['treats 30 as an adult'];
    },
  });
  const ac1 = criterion(verify(dir), 'AC-01');
  assert.equal(ac1.outcome, 'failed', JSON.stringify(ac1));
  assert.match(ac1.reason, /the test passes without the fix, so it does not prove it/);
  const list = execFileSync('git', ['worktree', 'list', '--porcelain'], { cwd: dir, encoding: 'utf8' });
  assert.equal(list.split('\n').filter((l) => l.startsWith('worktree ')).length, 1, list);
  console.log('  a test that passes on the start commit fails the entry');
}

// No start commit: nothing to compare with
{
  const dir = project({ started: false, fixed: true });
  const ac1 = criterion(verify(dir), 'AC-01');
  assert.equal(ac1.outcome, 'missing', JSON.stringify(ac1));
  assert.match(ac1.reason, /no start commit to compare with/);
  console.log('  a task without a start commit gives missing');
}

for (const dir of made) fs.rmSync(dir, { recursive: true, force: true });
console.log('acceptance-behavior: ok');
