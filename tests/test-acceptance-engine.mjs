import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  criterionFingerprint, evaluate, loadProof, readJunit, readTap, recordAttempt, recordReview,
  runAcceptance,
} from '../dist/modules/gate/index.js';
import { parseSettings } from '../dist/core/settings/schema.js';
import { writeSettings } from '../dist/core/settings/load.js';

process.env.NATIV_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'acceptance-home-'));
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'acceptance-engine-'));
const put = (dir, rel, text) => {
  fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
  fs.writeFileSync(path.join(dir, rel), text);
};
const names = (cases) => cases.map((c) => `${c.status}:${c.name}`);

// JUnit written by node --test itself
const real = tmp();
put(real, 'sample.test.mjs', `
import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
test('adds', () => {});
test('breaks', () => { assert.equal(1, 2); });
test('later', { skip: true }, () => {});
describe('group', () => { test('inner works', () => {}); });
`);
try {
  execFileSync('node', ['--test', '--test-reporter=junit', '--test-reporter-destination=out.xml', 'sample.test.mjs'],
    { cwd: real, stdio: 'ignore' });
} catch { /* the failing test makes node exit 1 */ }
const nodeCases = readJunit(fs.readFileSync(path.join(real, 'out.xml'), 'utf8'));
const byName = (list, text) => list.find((c) => c.name.includes(text));
assert.equal(byName(nodeCases, 'adds').status, 'passed');
assert.equal(byName(nodeCases, 'breaks').status, 'failed');
assert.ok(byName(nodeCases, 'breaks').message, 'failure message kept');
assert.equal(byName(nodeCases, 'later').status, 'skipped');
assert.equal(byName(nodeCases, 'inner works').status, 'passed');

// TAP written by node --test
let tapText = '';
try {
  tapText = execFileSync('node', ['--test', '--test-reporter=tap', 'sample.test.mjs'],
    { cwd: real, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
} catch (err) {
  tapText = err.stdout.toString();
}
const tapCases = readTap(tapText);
assert.equal(byName(tapCases, 'adds').status, 'passed');
assert.equal(byName(tapCases, 'breaks').status, 'failed');
assert.equal(byName(tapCases, 'later').status, 'skipped');
assert.equal(byName(tapCases, 'inner works').status, 'passed');
assert.equal(byName(tapCases, 'group'), undefined, 'a subtest parent is not a case');

// vitest-style
const vitest = `<?xml version="1.0" encoding="UTF-8" ?>
<testsuites name="vitest tests" tests="2" failures="1">
  <testsuite name="tests/login.test.ts" tests="2" failures="1">
    <testcase classname="tests/login.test.ts" name="login &gt; accepts valid credentials" time="0.01"></testcase>
    <testcase classname="tests/login.test.ts" name="login &gt; locks the account" time="0.02">
      <failure message="expected 4 to be 5" type="AssertionError">AssertionError: expected 4 to be 5</failure>
    </testcase>
  </testsuite>
</testsuites>`;
assert.deepEqual(names(readJunit(vitest)), [
  'passed:tests/login.test.ts > login > accepts valid credentials',
  'failed:tests/login.test.ts > login > locks the account',
]);
assert.equal(readJunit(vitest)[1].message, 'expected 4 to be 5');

// pytest-style
const pytest = `<?xml version="1.0" encoding="utf-8"?><testsuites><testsuite name="pytest" errors="1" tests="3">
<testcase classname="tests.test_login" name="test_ok" time="0.001" />
<testcase classname="tests.test_login" name="test_skip" time="0.0"><skipped type="pytest.skip" message="later">later</skipped></testcase>
<testcase classname="tests.test_login" name="test_err"><error message="boom">trace</error></testcase>
</testsuite></testsuites>`;
assert.deepEqual(names(readJunit(pytest)), [
  'passed:pytest > test_ok', 'skipped:pytest > test_skip', 'failed:pytest > test_err',
]);

// Hand-written: entities, CDATA, single quotes, nested suites, comments
const hand = `<testsuites>
<!-- a comment with <testcase name='nope'/> inside -->
<testsuite name='outer'>
  <testsuite name="inner &amp; more">
    <testcase name='quotes &quot;q&quot; &#65;&#x42;'><failure><![CDATA[a < b && c > d]]></failure></testcase>
    <testcase name="self closing"/>
  </testsuite>
  <testcase name="after inner"></testcase>
</testsuite>
</testsuites>`;
const handCases = readJunit(hand);
assert.deepEqual(names(handCases), [
  'failed:outer > inner & more > quotes "q" AB',
  'passed:outer > inner & more > self closing',
  'passed:outer > after inner',
]);
assert.equal(handCases[0].message, 'a < b && c > d');
assert.deepEqual(readJunit('not xml at all'), []);

// Report limits
const many = `<testsuite name="s">${'<testcase name="t"/>'.repeat(10_001)}</testsuite>`;
const cut = readJunit(many);
assert.equal(cut.length, 10_000);
assert.match(cut.cut, /cut/);
assert.equal(readJunit(vitest).cut, undefined);

// TAP by hand
const tap = `TAP version 13
ok 1 - first
not ok 2 - second
  ---
  error: 'it broke'
  ...
ok 3 - third # SKIP not now
not ok 4 - fourth # TODO later
    ok 1 - leaf a
    not ok 2 - leaf b
ok 5 - parent
1..5
`;
assert.deepEqual(names(readTap(tap)), [
  'passed:first', 'failed:second', 'skipped:third', 'skipped:fourth', 'passed:leaf a', 'failed:leaf b',
]);
assert.equal(readTap(tap)[1].message, 'it broke');

// Outcome table
const check = (extra = {}) => ({
  run: 'x', kind: 'unit', report: { format: 'junit', path: 'r.xml' }, files: ['tests/a.test.mjs'], ...extra,
});
const taskWith = (entry, checks = { a: check() }, criterion = {}) => ({
  acceptanceCriteria: ['AC-01: First thing'],
  acceptanceMap: { checks, criteria: { 'AC-01': { evidence: [entry], ...criterion } } },
});
const run = (extra = {}) => ({
  name: 'a', exitCode: 0, cases: [{ name: 'does the thing', status: 'passed' }], durationMs: 1, ...extra,
});
const one = (task, runs, reviews = []) => evaluate(task, runs, reviews)[0];

assert.equal(one(taskWith({ check: 'a', tests: ['does the'] }), [run()]).outcome, 'passed');
const failedCase = one(
  taskWith({ check: 'a', tests: ['does'] }),
  [run({ cases: [{ name: 'does the thing', status: 'failed', message: 'nope' }] })],
);
assert.equal(failedCase.outcome, 'failed');
assert.match(failedCase.reason, /nope/);
assert.deepEqual(failedCase.cases, ['does the thing']);
assert.equal(one(taskWith({ check: 'a' }), [run({ exitCode: 1 })]).outcome, 'failed', 'non-zero exit');
const cannotRun = one(taskWith({ check: 'a' }), [run({ exitCode: 1, error: 'spawn failed', cases: null })]);
assert.equal(cannotRun.outcome, 'failed');
assert.match(cannotRun.reason, /spawn failed/);
assert.equal(one(taskWith({ check: 'a' }), [run({ cases: null })]).outcome, 'failed', 'no report');
const noMatch = one(taskWith({ check: 'a', tests: ['locks it'] }), [run()]);
assert.equal(noMatch.outcome, 'missing');
assert.match(noMatch.reason, /No test matched "locks it"/);
assert.match(noMatch.next, /Add or fix a test whose name contains "locks it" in tests\/a\.test\.mjs/);
const noTests = one(taskWith({ check: 'a' }), [run({ cases: [] })]);
assert.equal(noTests.outcome, 'missing');
assert.match(noTests.reason, /ran no tests/);
const skipped = one(taskWith({ check: 'a' }), [run({ cases: [{ name: 'x', status: 'skipped' }] })]);
assert.equal(skipped.outcome, 'skipped');
const weak = one(
  taskWith({ check: 's' }, { s: { run: 'x', kind: 'static-config' } }, { kind: 'integration' }),
  [run({ name: 's', cases: null })],
);
assert.equal(weak.outcome, 'missing');
assert.match(weak.reason, /static-config check cannot prove an integration criterion/);
assert.equal(
  one(taskWith({ check: 'i', tests: ['does'] }, { i: check({ kind: 'integration' }) }, { kind: 'unit' }),
    [run({ name: 'i' })]).outcome,
  'passed', 'integration satisfies unit',
);
for (const kind of ['static-config', 'docs', 'probe']) {
  const task = taskWith({ check: 's' }, { s: { run: 'x', kind } });
  assert.equal(one(task, [run({ name: 's', cases: null })]).outcome, 'passed', `${kind} without report`);
  assert.equal(one(task, [run({ name: 's', cases: null, exitCode: 2 })]).outcome, 'failed');
}
assert.equal(one(taskWith({ check: 'a' }), []).outcome, 'missing', 'a check that never ran');

// Hint, criterion-level tests, review, unmapped
assert.equal(
  one(taskWith({ check: 'a', tests: ['nothing'] }, { a: check() }, { hint: 'Do this.' }), [run()]).next,
  'Do this.',
);
assert.equal(one(taskWith({ check: 'a' }, { a: check() }, { tests: ['does'] }), [run()]).outcome, 'passed');
assert.equal(one(taskWith({ check: 'a', tests: ['does'] }), [run()]).next, undefined, 'no next when passed');
const reviewTask = {
  acceptanceCriteria: ['AC-05: Clear message'],
  acceptanceMap: { checks: {}, criteria: { 'AC-05': { review: 'Judge the message.' } } },
};
assert.equal(one(reviewTask, []).outcome, 'review');
assert.equal(one(reviewTask, [], [{ id: 'AC-05', result: 'pass' }]).outcome, 'passed');
assert.equal(one(reviewTask, [], [{ id: 'AC-05', result: 'fail' }]).outcome, 'failed');
const unmapped = evaluate({ acceptanceCriteria: ['Plain line', 'AC-02: Mapped'] }, [], []);
assert.deepEqual(unmapped.map((r) => r.outcome), ['missing', 'missing']);
assert.match(unmapped[0].reason, /No check/);
assert.ok(unmapped[0].next);

// The worst outcome wins
const multi = {
  acceptanceCriteria: ['AC-01: Both'],
  acceptanceMap: {
    checks: { a: check(), b: check() },
    criteria: { 'AC-01': { evidence: [{ check: 'a' }, { check: 'b', tests: ['absent'] }] } },
  },
};
assert.equal(one(multi, [run(), run({ name: 'b' })]).outcome, 'missing');
assert.deepEqual(one(multi, [run(), run({ name: 'b' })]).checks, ['a', 'b']);
assert.equal(one(multi, [run(), run({ name: 'b', exitCode: 1 })]).outcome, 'failed');
multi.acceptanceMap.criteria['AC-01'].evidence[1].tests = ['does'];
multi.acceptanceMap.checks.b = check();
assert.equal(
  one(multi, [run(), run({ name: 'b', cases: [{ name: 'does', status: 'skipped' }] })]).outcome, 'skipped',
);
assert.equal(one(multi, [run(), run({ name: 'b' })]).outcome, 'passed');

// runAcceptance with real commands
const writer = (xml) => `require('fs').mkdirSync('reports',{recursive:true});require('fs').writeFileSync('reports/r.xml',${JSON.stringify(xml)});`;
const okXml = '<testsuite name="s"><testcase name="works fine"/></testsuite>';
function project() {
  const dir = tmp();
  put(dir, 'tests/a.test.mjs', 'one');
  put(dir, 'src/code.js', 'code');
  put(dir, 'write-ok.js', writer(okXml));
  put(dir, 'noop.js', '');
  return dir;
}
const runTask = () => ({
  id: 'task-9',
  targetFiles: ['src/code.js'],
  acceptanceCriteria: ['AC-01: Works', 'AC-02: Nothing written', 'AC-03: Cannot start', 'AC-04: Looks right'],
  acceptanceMap: {
    checks: {
      good: { run: 'node write-ok.js', kind: 'unit', report: { format: 'junit', path: 'reports/r.xml' } },
      silent: { run: 'node noop.js', kind: 'unit', report: { format: 'junit', path: 'reports/none.xml' } },
      ghost: { run: 'nativ-no-such-program-xyz', kind: 'probe' },
    },
    criteria: {
      'AC-01': { evidence: [{ check: 'good', tests: ['works fine'] }] },
      'AC-02': { evidence: [{ check: 'silent' }] },
      'AC-03': { evidence: [{ check: 'ghost' }] },
      'AC-04': { review: 'Looks right.' },
    },
  },
});
const dir = project();
const report = await runAcceptance(runTask(), { cwd: dir, configDir: dir, timeout: 30_000 });
const outcomes = Object.fromEntries(report.results.map((r) => [r.id, r.outcome]));
assert.deepEqual(outcomes, { 'AC-01': 'passed', 'AC-02': 'failed', 'AC-03': 'failed', 'AC-04': 'review' });
assert.equal(report.mode, 'warn');
assert.deepEqual(report.counts, { required: 3, verified: 1 });
assert.deepEqual(report.checks.map((c) => c.name), ['ghost', 'good', 'silent']);
assert.match(report.results[1].reason, /wrote no report/);
assert.ok(report.checks.find((c) => c.name === 'ghost').logFile, 'a failed check keeps its log');
assert.match(report.fingerprints['AC-01'], /^[0-9a-f]{64}$/);

// A report from before the run is not read
const stale = project();
put(stale, 'reports/none.xml', '<testsuite name="s"><testcase name="old"/></testsuite>');
const staleTask = runTask();
staleTask.acceptanceMap.criteria['AC-02'] = { evidence: [{ check: 'silent', tests: ['old'] }] };
const staleReport = await runAcceptance(staleTask, { cwd: stale, configDir: stale, timeout: 30_000 });
assert.equal(staleReport.results[1].outcome, 'failed');

// No map and mode off
assert.equal(await runAcceptance({ id: 't', acceptanceCriteria: ['x'], targetFiles: [] }, { cwd: dir, configDir: dir }), null);
const off = project();
writeSettings(off, { acceptance: { mode: 'off' } });
assert.equal(await runAcceptance(runTask(), { cwd: off, configDir: off }), null);

// Fingerprints
const fpDir = tmp();
put(fpDir, 'src/a.js', 'a');
put(fpDir, 'src/sub/b.js', 'b');
put(fpDir, 'tests/a.test.mjs', 't');
put(fpDir, 'other/unrelated.txt', 'u');
const fpTask = (over = {}) => ({
  targetFiles: ['src/', 'missing/file.js'],
  acceptanceCriteria: ['AC-01: First thing'],
  acceptanceMap: {
    checks: { a: check({ files: ['tests/*.test.mjs'] }) },
    criteria: { 'AC-01': { evidence: [{ check: 'a', tests: ['x'] }] } },
  },
  ...over,
});
const fp = (task = fpTask()) => criterionFingerprint(fpDir, task, 'AC-01');
const base = fp();
assert.equal(fp(), base, 'stable');
put(fpDir, 'other/unrelated.txt', 'changed');
assert.equal(fp(), base, 'an unrelated file');
put(fpDir, 'src/sub/b.js', 'b2');
const afterTarget = fp();
assert.notEqual(afterTarget, base, 'a target file in a folder');
put(fpDir, 'tests/a.test.mjs', 't2');
const afterCheckFile = fp();
assert.notEqual(afterCheckFile, afterTarget, 'a check file from a glob');
const edited = fpTask();
edited.acceptanceMap.checks.a.run = 'y';
assert.notEqual(fp(edited), afterCheckFile, 'the run');
const retext = fpTask({ acceptanceCriteria: ['AC-01: First thing changed'] });
assert.notEqual(fp(retext), afterCheckFile, 'the criterion text');
const remapped = fpTask();
remapped.acceptanceMap.criteria['AC-01'].evidence[0].tests = ['y'];
assert.notEqual(fp(remapped), afterCheckFile, 'the map');
put(fpDir, 'missing/file.js', 'now here');
assert.notEqual(fp(), afterCheckFile, 'a missing file that appears');
// Uncommitted edits with git
execFileSync('git', ['init', '-q'], { cwd: fpDir });
execFileSync('git', ['add', '.'], { cwd: fpDir });
execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'x'], { cwd: fpDir });
const committed = fp();
put(fpDir, 'src/a.js', 'uncommitted edit');
assert.notEqual(fp(), committed, 'an uncommitted edit');
put(fpDir, 'src/new.js', 'untracked');
assert.notEqual(fp(), committed, 'an untracked file');

// The proof store keeps 20 attempts
const store = tmp();
assert.deepEqual(loadProof(store, 'task-1'), { version: 1, attempts: [], reviews: [] });
for (let i = 0; i < 25; i++) {
  recordAttempt(store, 'task-1', { at: `t${i}`, source: 'verify', mode: 'warn', results: [], checks: [] });
}
const proof = loadProof(store, 'task-1');
assert.equal(proof.attempts.length, 20);
assert.equal(proof.attempts[0].at, 't5');
assert.equal(proof.attempts[19].at, 't24');
recordReview(store, 'task-1', { id: 'AC-05', result: 'fail', at: 'a', by: 'verifier', fingerprint: 'f' });
recordReview(store, 'task-1', { id: 'AC-05', result: 'pass', at: 'b', by: 'verifier', fingerprint: 'f' });
assert.deepEqual(loadProof(store, 'task-1').reviews.map((r) => r.result), ['pass']);

// Settings
assert.equal(parseSettings({}).acceptance.mode, 'warn');
assert.equal(parseSettings({ acceptance: { mode: 'block' } }).acceptance.mode, 'block');
assert.equal(parseSettings({ acceptance: { mode: 'off', policy: [] } }).acceptance.mode, 'off');
assert.throws(() => parseSettings({ acceptance: { mode: 'loud' } }), /acceptance\.mode/);
assert.throws(() => parseSettings({ acceptance: 'warn' }), /acceptance/);

console.log('acceptance engine tests passed');
