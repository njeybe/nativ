// Risk policy: rules in acceptance.policy ask for stronger evidence on the tasks they cover,
// and never lower a mode or a requirement.
import './helpers/test-home.mjs';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseSettings } from '../dist/core/settings/schema.js';
import { kindMeets, policyFor } from '../dist/core/acceptance/policy.js';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const cliPath = path.join(repo, 'bin', 'cli.js');
const tmpBase = fs.realpathSync(os.tmpdir());
process.env.GIT_CEILING_DIRECTORIES = tmpBase;
process.env.NATIV_AGENT_ID = 'a1';

const made = [];
const put = (dir, rel, text) => {
  fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
  fs.writeFileSync(path.join(dir, rel), text);
};

function cli(dir, args) {
  const env = { ...process.env, NATIV_PROVIDER_CHILD: '1' };
  const r = spawnSync(process.execPath, [cliPath, ...args], { cwd: dir, encoding: 'utf8', env });
  return { status: r.status, stdout: r.stdout, stderr: r.stderr, all: `${r.stdout}\n${r.stderr}` };
}

const PASSING_TEST = "import test from 'node:test';\ntest('it works', () => {});\n";
const CHECKS = {
  unit: {
    run: 'node --test --test-reporter=tap it.test.mjs', kind: 'unit',
    report: { format: 'tap' }, files: ['it.test.mjs'],
  },
  integ: {
    run: 'node --test --test-reporter=tap it.test.mjs', kind: 'integration',
    report: { format: 'tap' }, files: ['it.test.mjs'],
  },
  docs: { run: 'node -e 0', kind: 'docs' },
};

function baseTask(over) {
  return {
    id: 'task-1', title: 'Policy task', description: 'x', assignedSubagent: 'backend',
    dependencies: [], targetFiles: ['it.test.mjs'], status: 'in_progress',
    verificationCommand: 'node --version', notes: '',
    acceptanceCriteria: ['AC-01: it works'],
    acceptanceMap: {
      checks: CHECKS,
      criteria: { 'AC-01': { evidence: [{ check: 'unit', tests: ['it works'] }] } },
    },
    ...over,
  };
}

function project(task, config) {
  const dir = fs.mkdtempSync(path.join(tmpBase, 'nativ-acceptance-policy-'));
  made.push(dir);
  put(dir, 'it.test.mjs', PASSING_TEST);
  const plan = {
    version: '1.0.0', projectName: 'acceptance-policy', lastUpdated: new Date().toISOString(),
    overallStatus: 'in_progress', activeMilestoneId: 'm1',
    milestones: [{ id: 'm1', name: 'One', status: 'in_progress', tasks: [task] }],
  };
  put(dir, '.ai/master_plan.json', JSON.stringify(plan));
  put(dir, '.nativ/config.json', JSON.stringify({ acceptance: config }));
  const git = (...args) => execFileSync('git', args, { cwd: dir, stdio: 'ignore' });
  git('init', '-q');
  git('config', 'user.email', 't@t.t');
  git('config', 'user.name', 't');
  git('add', '-A');
  git('commit', '-qm', 'base');
  return dir;
}

function verify(dir) {
  const r = cli(dir, ['verify', 'task-1', '--json']);
  return { status: r.status, ...JSON.parse(r.stdout).tasks[0].result };
}
const find = (acceptance, id) => acceptance.results.find((x) => x.id === id);
const policy = [
  { name: 'auth', files: ['src/auth/**'], require: { kind: 'integration', review: true } },
  { name: 'docs', files: ['docs/**', '*.md'], require: { kind: 'docs' } },
];
const warn = (rules) => ({ mode: 'warn', policy: rules });

// An auth task needs an integration check and a review criterion; a docs task passes with a docs check
{
  const weak = project(baseTask({ targetFiles: ['src/auth/login.mjs', 'it.test.mjs'] }), warn(policy));
  const result = verify(weak);
  const ac = find(result.acceptance, 'AC-01');
  assert.equal(ac.outcome, 'missing', JSON.stringify(ac));
  assert.equal(ac.reason, 'policy auth needs an integration check');
  const review = find(result.acceptance, 'POLICY-REVIEW');
  assert.equal(review.outcome, 'missing', JSON.stringify(review));
  assert.equal(review.reason, 'policy auth needs a reviewed criterion');
  assert.deepEqual(result.acceptance.policy, ['auth']);
  assert.equal(result.acceptance.mode, 'warn');
  assert.equal(result.status, 0, 'warn mode does not fail the task');

  const strong = baseTask({ targetFiles: ['src/auth/login.mjs', 'it.test.mjs'] });
  strong.acceptanceCriteria.push('AC-02: a reviewer approves the login flow');
  strong.acceptanceMap.criteria['AC-01'].evidence[0].check = 'integ';
  strong.acceptanceMap.criteria['AC-02'] = { review: 'Check the login flow.' };
  const good = verify(project(strong, warn(policy))).acceptance;
  assert.equal(find(good, 'AC-01').outcome, 'passed', JSON.stringify(good.results));
  assert.equal(find(good, 'AC-02').outcome, 'review');
  assert.equal(find(good, 'POLICY-REVIEW'), undefined);

  const docsTask = baseTask({ targetFiles: ['docs/guide.md'] });
  docsTask.acceptanceMap.criteria['AC-01'] = { evidence: [{ check: 'docs' }] };
  const docs = verify(project(docsTask, warn(policy))).acceptance;
  assert.equal(find(docs, 'AC-01').outcome, 'passed', JSON.stringify(docs.results));
  assert.equal(docs.results.length, 1, 'a docs task gets no extra result');
  assert.deepEqual(docs.policy, ['docs']);
  console.log('  an auth task needs an integration check and a review; a docs task passes with docs');
}

// The strongest rule wins when several apply
{
  const rules = [
    { name: 'wide', files: ['src/**'], require: { kind: 'unit' } },
    { name: 'auth', files: ['src/auth/**'], require: { kind: 'integration' } },
    { name: 'last', files: ['src/auth/**'], require: { kind: 'static-config' } },
  ];
  const merged = policyFor({ targetFiles: ['src/auth/a.ts'] }, rules);
  assert.equal(merged.kind, 'integration');
  assert.deepEqual(merged.rules, ['wide', 'auth', 'last']);
  const task = baseTask({ targetFiles: ['src/auth/a.ts', 'it.test.mjs'] });
  const ac = find(verify(project(task, warn(rules))).acceptance, 'AC-01');
  assert.equal(ac.reason, 'policy auth needs an integration check');
  const probe = policyFor({ targetFiles: ['x'] }, [
    { name: 'a', files: ['x'], require: { kind: 'probe', review: true } },
    { name: 'b', files: ['x'], require: { kind: 'unit', regression: true, mode: 'block' } },
  ]);
  assert.deepEqual(
    [probe.kind, probe.review, probe.regression, probe.mode], ['probe', true, true, 'block'],
  );
  console.log('  the strongest kind wins and any true flag wins');
}

// changeKind rules
{
  const rules = [{ name: 'fixes', changeKind: 'fix', require: { regression: true } }];
  const fix = baseTask({ changeKind: 'fix' });
  const acceptance = verify(project(fix, warn(rules))).acceptance;
  const reg = find(acceptance, 'POLICY-REGRESSION');
  assert.equal(reg.outcome, 'missing', JSON.stringify(acceptance.results));
  assert.equal(reg.reason, 'policy fixes needs a regression entry');
  assert.deepEqual(acceptance.policy, ['fixes']);

  const feature = verify(project(baseTask({ changeKind: 'feature' }), warn(rules))).acceptance;
  assert.equal(feature.policy, undefined);
  assert.equal(find(feature, 'POLICY-REGRESSION'), undefined);

  const kindRule = [{ name: 'features', changeKind: 'feature', require: { kind: 'integration' } }];
  const weak = verify(project(baseTask({ changeKind: 'feature' }), warn(kindRule))).acceptance;
  assert.equal(find(weak, 'AC-01').reason, 'policy features needs an integration check');
  console.log('  changeKind rules cover a task by its kind');
}

// A policy can make a task strict in a warn project
{
  const rules = [{ name: 'auth', files: ['src/auth/**'], require: { mode: 'block' } }];
  const covered = baseTask({ targetFiles: ['src/auth/a.ts', 'it.test.mjs'] });
  covered.acceptanceMap.criteria['AC-01'].evidence[0].tests = ['no such test'];
  const strict = verify(project(covered, warn(rules)));
  assert.equal(strict.acceptance.mode, 'block');
  assert.equal(strict.success, false, 'a missing criterion fails a covered task');
  assert.notEqual(strict.status, 0);

  const other = baseTask();
  other.acceptanceMap.criteria['AC-01'].evidence[0].tests = ['no such test'];
  const loose = verify(project(other, warn(rules)));
  assert.equal(loose.acceptance.mode, 'warn');
  assert.equal(loose.status, 0, 'a task no rule covers stays in warn');
  console.log('  require.mode block makes a covered task strict in a warn project');
}

// Nothing is lowered, and an uncovered task is unchanged
{
  const none = verify(project(baseTask(), warn(policy))).acceptance;
  assert.equal(none.policy, undefined);
  assert.equal(none.results.length, 1);
  assert.equal(find(none, 'AC-01').outcome, 'passed', JSON.stringify(none.results));

  const rules = [{ name: 'auth', files: ['it.test.mjs'], require: { kind: 'docs', mode: 'warn' } }];
  const failing = baseTask();
  failing.acceptanceMap.criteria['AC-01'].evidence[0].tests = ['no such test'];
  const kept = verify(project(failing, { mode: 'block', policy: rules }));
  assert.equal(kept.acceptance.mode, 'block', 'a warn rule never lowers block');
  assert.equal(find(kept.acceptance, 'AC-01').outcome, 'missing');
  assert.equal(kept.success, false);

  const off = verify(project(baseTask(), { mode: 'off', policy }));
  assert.equal(off.acceptance, undefined, 'off stays off');
  console.log('  a policy never lowers a mode or a requirement; an uncovered task is unchanged');
}

// The policy shows in the text a worker sees
{
  const dir = project(baseTask({ targetFiles: ['src/auth/a.ts', 'it.test.mjs'] }), warn(policy));
  const text = cli(dir, ['verify', 'task-1']).all;
  assert.match(text, /^Policy: auth$/m, text);
  assert.match(text, /POLICY-REVIEW/);
  console.log('  verify shows which policy rules applied');
}

// Settings errors
{
  const bad = (rules, pattern) => assert.throws(
    () => parseSettings({ acceptance: { policy: rules } }), pattern,
  );
  const ok = { name: 'a', files: ['src/**'], require: { kind: 'unit' } };
  assert.deepEqual(parseSettings({ acceptance: { policy: [ok] } }).acceptance.policy, [ok]);
  assert.deepEqual(parseSettings({}).acceptance.policy, []);
  bad('x', /^Error: Setting acceptance\.policy must be a list/);
  bad(['x'], /Setting acceptance\.policy entry 1, field entry/);
  bad([{ files: ['a'], require: {} }], /Setting acceptance\.policy entry 1, field name/);
  bad([{ name: 'a', require: {} }], /Setting acceptance\.policy entry "a", field files: needs files or changeKind/);
  bad([ok, ok], /entry "a", field name: is used twice/);
  bad([{ ...ok, files: 'src' }], /entry "a", field files: must be a non-empty list/);
  bad([{ ...ok, files: [] }], /entry "a", field files: must be a non-empty list/);
  for (const pattern of ['src/{a,b}', 'src/[a]', '!src', '/etc/x', 'C:\\x', '../x', 'a/../b', ' ']) {
    bad([{ ...ok, files: [pattern] }], /entry "a", field files: ".*" must be a relative pattern/);
  }
  bad([{ ...ok, changeKind: 'big' }], /entry "a", field changeKind: must be one of/);
  bad([{ ...ok, require: undefined }], /entry "a", field require: must be an object/);
  bad([{ ...ok, require: { kind: 'strong' } }], /field require\.kind: must be one of docs/);
  bad([{ ...ok, require: { review: 'yes' } }], /field require\.review: must be true or false/);
  bad([{ ...ok, require: { regression: 1 } }], /field require\.regression: must be true or false/);
  bad([{ ...ok, require: { mode: 'off' } }], /field require\.mode: must be one of warn, block/);
  console.log('  every settings error names the entry and the field');
}

// A property check meets a unit policy and nothing stronger
{
  assert.equal(kindMeets('property', 'unit'), true);
  assert.equal(kindMeets('property', 'docs'), true);
  assert.equal(kindMeets('property', 'integration'), false);
  assert.equal(kindMeets('property', 'probe'), false);
  assert.equal(kindMeets('unit', 'integration'), false);
  const rules = [{ name: 'core', files: ['src/core/**'], require: { kind: 'unit' } }];
  const covered = policyFor({ targetFiles: ['src/core/a.ts'] }, rules);
  assert.equal(kindMeets('property', covered.kind), true);
  console.log('  a property check meets a unit policy and no stronger kind');
}

// acceptance.propertyMinRuns defaults to 100 and refuses a bad value
{
  assert.equal(parseSettings({}).acceptance.propertyMinRuns, 100);
  assert.equal(parseSettings({ acceptance: { propertyMinRuns: 250 } }).acceptance.propertyMinRuns, 250);
  assert.equal(parseSettings({ acceptance: { propertyMinRuns: 1000000 } }).acceptance.propertyMinRuns, 1000000);
  for (const bad of [0, 1000001, 2.5, '100', -1]) {
    assert.throws(
      () => parseSettings({ acceptance: { propertyMinRuns: bad } }),
      /Setting acceptance\.propertyMinRuns must be a whole number from 1 to 1000000\./,
      `value ${String(bad)}`,
    );
  }
  console.log('  acceptance.propertyMinRuns defaults to 100 and names itself when refused');
}

for (const dir of made) fs.rmSync(dir, { recursive: true, force: true });
console.log('acceptance-policy: ok');
