// Fewer tests run than at the start of the task: a warning with both counts, a second run only when
// the task changed what decides which tests run, and a reason whenever the count cannot be compared.
import './helpers/test-home.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { makeTmpRoot } from './helpers/tmp-root.mjs';
import { CircuitBreaker } from '../dist/governor/circuit-breaker.js';
import { runTests } from '../dist/core/verifier/refactor-tests.js';
import { compareRunCount } from '../dist/core/verifier/test-run-count.js';
import { testReviewLines } from '../dist/core/verifier/test-review-text.js';

const TASK_ID = 'task-run-count';
const COMMAND = 'node check.mjs';
const PLAIN_COMMAND = 'node check.mjs plain';
const CHECK_MS = 60_000;
const NO_REVIEW = { baselineRef: null, warnings: [], expectations: [], notChecked: [] };
const THREE = ['adds', 'subtracts', 'multiplies'];
const TWO = ['adds', 'subtracts'];
const scratch = [];

process.on('exit', () => {
  for (const dir of scratch) fs.rmSync(dir, { recursive: true, force: true });
});

const lines = (...rows) => `${rows.join('\n')}\n`;
const toCrlf = (text) => text.replace(/\n/g, '\r\n');
const testFile = (names) => lines(...names.map((name) => `test('${name}', () => {});`));
const taskOf = (extra = {}) => ({
  id: TASK_ID, title: 'Tidy the sum tests', description: '', targetFiles: ['tests/sum.test.mjs'],
  verificationCommand: COMMAND, acceptanceCriteria: [], ...extra,
});

function scratchDir(prefix) {
  const dir = makeTmpRoot(prefix);
  scratch.push(dir);
  return dir;
}

function git(cwd, ...args) {
  const res = spawnSync('git', args, { cwd, encoding: 'utf8' });
  assert.equal(res.status, 0, `git ${args.join(' ')}: ${res.stderr}`);
  return res.stdout.trim();
}

function writeFiles(dir, files) {
  for (const [rel, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), text);
  }
}

// A repository whose start commit holds `files`, with the task's start recorded.
function startRepo(files) {
  const dir = scratchDir('nativ-run-count-');
  git(dir, 'init', '-q');
  git(dir, 'config', 'user.email', 't@example.com');
  git(dir, 'config', 'user.name', 'T');
  git(dir, 'config', 'commit.gpgsign', 'false');
  git(dir, 'config', 'core.autocrlf', 'false');
  writeFiles(dir, files);
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', 'start');
  CircuitBreaker.recordBaseline(dir, TASK_ID, git(dir, 'rev-parse', 'HEAD'));
  return dir;
}

// Applies the task's edits and stages them, so added files are part of the diff.
function edit(dir, files) {
  writeFiles(dir, files);
  git(dir, 'add', '-A');
}

// The project's check. Each run appends a line to the marker file. `plain` prints no test report;
// otherwise one TAP line per test in tests/sum.test.mjs, where broken fails, skip is skipped, slow runs long.
function checkScript(marker) {
  return String.raw`import fs from 'node:fs';
fs.appendFileSync(${JSON.stringify(marker)}, 'run\n');
if (process.argv[2] === 'plain') {
  console.log('all good');
} else {
  const text = fs.readFileSync('tests/sum.test.mjs', 'utf8');
  const names = [...text.matchAll(/^test\('([^']*)'/gm)].map((m) => m[1]);
  console.log('1..' + names.length);
  names.forEach((name, i) => {
    const state = name.startsWith('broken') ? 'not ok' : 'ok';
    const skip = name.startsWith('skip') ? ' # SKIP' : '';
    console.log(state + ' ' + (i + 1) + ' - ' + name + skip);
  });
  if (names.some((name) => name.startsWith('slow'))) {
    await new Promise((done) => setTimeout(done, 10_000));
  }
  process.exitCode = names.some((name) => name.startsWith('broken')) ? 1 : 0;
}
`;
}

function markerFile() {
  return path.join(scratchDir('nativ-run-count-marks-'), 'runs.log');
}

// How many times the check ran, from the marker file.
function runsOf(marker) {
  if (!fs.existsSync(marker)) return 0;
  return fs.readFileSync(marker, 'utf8').split('\n').filter(Boolean).length;
}

// Runs the check as the gate does, then compares its count with the start commit's.
async function gateAndCompare(dir, task, { review = NO_REVIEW, timeoutMs = CHECK_MS } = {}) {
  const { result } = await runTests(task.verificationCommand, dir, CHECK_MS);
  return compareRunCount({ root: dir, workDir: dir, task, gate: result, timeoutMs, review });
}

console.log('--- tests that ran, against the start commit ---');
{
  const marker = markerFile();
  const dir = startRepo({ 'check.mjs': checkScript(marker), 'tests/sum.test.mjs': testFile(THREE) });
  edit(dir, { 'tests/sum.test.mjs': toCrlf(testFile(TWO)) });
  const review = await gateAndCompare(dir, taskOf());
  assert.deepEqual(review.warnings, [{
    path: COMMAND,
    kind: 'fewer_run',
    detail: 'fewer tests ran: 2 now, 3 at the start of the task; no longer run: multiplies',
  }]);
  assert.deepEqual(review.notChecked, []);
  assert.ok(testReviewLines(review, TASK_ID).some((line) => line.includes('fewer tests ran: 2 now')));
  assert.equal(runsOf(marker), 2, 'the check, then the start commit');
  console.log('  ok fewer tests warn with both counts and the name that is gone, in the terminal lines too');
}

{
  const marker = markerFile();
  const dir = startRepo({ 'check.mjs': checkScript(marker), 'tests/sum.test.mjs': testFile(THREE) });
  edit(dir, { 'tests/sum.test.mjs': testFile(['adds', 'subtracts', 'renamed']) });
  const review = await gateAndCompare(dir, taskOf());
  assert.deepEqual(review.warnings, []);
  assert.deepEqual(review.notChecked, []);
  assert.equal(runsOf(marker), 2);
  console.log('  ok the same count gives no warning');
}

{
  const marker = markerFile();
  const dir = startRepo({ 'check.mjs': checkScript(marker), 'tests/sum.test.mjs': testFile(THREE) });
  edit(dir, { 'tests/sum.test.mjs': testFile([...THREE, 'divides']) });
  const review = await gateAndCompare(dir, taskOf());
  assert.deepEqual(review.warnings, []);
  assert.deepEqual(review.notChecked, []);
  assert.equal(runsOf(marker), 2);
  console.log('  ok more tests give no warning');
}

{
  const marker = markerFile();
  const seven = ['one', 'two', 'three', 'four', 'five', 'six', 'seven'];
  const dir = startRepo({ 'check.mjs': checkScript(marker), 'tests/sum.test.mjs': testFile(seven) });
  edit(dir, { 'tests/sum.test.mjs': testFile(['ten']) });
  const review = await gateAndCompare(dir, taskOf());
  assert.deepEqual(review.warnings, [{
    path: COMMAND,
    kind: 'fewer_run',
    detail: 'fewer tests ran: 1 now, 7 at the start of the task; '
      + 'no longer run: one, two, three, four, five and 2 more',
  }]);
  console.log('  ok at most five lost names are listed, the rest are counted');
}

{
  const marker = markerFile();
  const dir = startRepo({
    'check.mjs': checkScript(marker), 'tests/sum.test.mjs': testFile(['adds', 'subtracts', 'skip later']),
  });
  edit(dir, { 'tests/sum.test.mjs': testFile(TWO) });
  const review = await gateAndCompare(dir, taskOf());
  assert.deepEqual(review.warnings, []);
  assert.deepEqual(review.notChecked, []);
  console.log('  ok a skipped test at the start is not counted as run');
}

console.log('--- when the count cannot be compared ---');
{
  const marker = markerFile();
  const dir = startRepo({ 'check.mjs': checkScript(marker), 'tests/sum.test.mjs': testFile(THREE) });
  edit(dir, { 'tests/sum.test.mjs': testFile(TWO) });
  const review = await gateAndCompare(dir, taskOf({ verificationCommand: PLAIN_COMMAND }));
  assert.deepEqual(review.warnings, []);
  assert.deepEqual(review.notChecked, [], 'the reason is not a file the review could not judge');
  assert.equal(review.runCountNote, 'the check printed no readable test report');
  assert.deepEqual(testReviewLines(review, TASK_ID), [], 'the terminal prints nothing for the count');
  assert.equal(runsOf(marker), 1, 'no start commit run when the check has no report');
  console.log('  ok no readable report is recorded, and the start commit is not run');
}

{
  const marker = markerFile();
  const dir = startRepo({
    'check.mjs': checkScript(marker), 'tests/sum.test.mjs': testFile(['broken adds', 'subtracts', 'multiplies']),
  });
  edit(dir, { 'tests/sum.test.mjs': testFile(TWO) });
  const review = await gateAndCompare(dir, taskOf());
  assert.deepEqual(review.warnings, []);
  assert.deepEqual(review.notChecked, []);
  assert.equal(review.runCountNote, 'the check fails at the start commit');
  assert.equal(runsOf(marker), 2);
  console.log('  ok a start commit whose check fails is recorded, not warned');
}

{
  const marker = markerFile();
  const dir = startRepo({
    'check.mjs': checkScript(marker), 'tests/sum.test.mjs': testFile(['slow adds', 'subtracts', 'multiplies']),
  });
  edit(dir, { 'tests/sum.test.mjs': testFile(TWO) });
  const review = await gateAndCompare(dir, taskOf(), { timeoutMs: 2000 });
  assert.deepEqual(review.warnings, []);
  assert.deepEqual(review.notChecked, []);
  assert.equal(review.runCountNote, 'the check timed out at the start commit');
  assert.equal(runsOf(marker), 2);
  console.log('  ok a start commit that runs past the check limit is recorded, not warned');
}

console.log('--- when the count is not compared on purpose ---');
{
  const marker = markerFile();
  const dir = startRepo({ 'check.mjs': checkScript(marker), 'tests/sum.test.mjs': testFile(THREE) });
  edit(dir, { 'tests/sum.test.mjs': testFile(TWO) });
  const review = await gateAndCompare(dir, taskOf({ retiresTests: ['tests/sum.test.mjs'] }));
  assert.deepEqual(review.warnings, []);
  assert.deepEqual(review.notChecked, []);
  assert.equal(review.runCountNote, 'the task retires tests on purpose');
  assert.equal(runsOf(marker), 1, 'a retiring task runs no start commit');
  console.log('  ok a task that retires tests records why, and runs no start commit');
}

{
  const marker = markerFile();
  const dir = startRepo({ 'check.mjs': checkScript(marker), 'tests/sum.test.mjs': testFile(THREE) });
  edit(dir, { 'tests/sum.test.mjs': testFile(TWO) });
  const review = await gateAndCompare(dir, taskOf({ refactor: { file: 'src/sum.mjs' } }));
  assert.deepEqual(review.warnings, []);
  assert.deepEqual(review.notChecked, []);
  assert.equal(runsOf(marker), 1, 'a refactor has its own comparison');
  console.log('  ok a refactor task leaves the comparison to its own gate');
}

console.log('--- the second run, only when it can change the answer ---');
{
  const marker = markerFile();
  const dir = startRepo({
    'check.mjs': checkScript(marker),
    'tests/sum.test.mjs': testFile(THREE),
    'src/sum.mjs': 'export const add = (a, b) => a + b;\n',
  });
  edit(dir, { 'src/sum.mjs': 'export const add = (a, b) => b + a;\n' });
  const review = await gateAndCompare(dir, taskOf());
  assert.deepEqual(review.warnings, []);
  assert.deepEqual(review.notChecked, []);
  assert.equal(runsOf(marker), 1, 'no test file changed, so no start commit run');
  console.log('  ok a task without test changes starts no second run');
}

{
  const marker = markerFile();
  const dir = startRepo({ 'check.mjs': checkScript(marker), 'tests/sum.test.mjs': testFile(THREE) });
  edit(dir, { 'tests/sum.feature': 'Feature: sums\n' });
  const unjudged = [{ path: 'tests/sum.feature', reason: 'no language reads this kind of file' }];
  const review = await gateAndCompare(dir, taskOf(), { review: { ...NO_REVIEW, notChecked: unjudged } });
  assert.deepEqual(review.warnings, []);
  assert.deepEqual(review.notChecked, unjudged);
  assert.equal(runsOf(marker), 2, 'a file nothing can judge is a reason to run the start commit');
  console.log('  ok a changed file nothing can judge is a reason to compare');
}

console.log('--- an error while counting ---');
{
  const marker = markerFile();
  const dir = startRepo({ 'check.mjs': checkScript(marker), 'tests/sum.test.mjs': testFile(THREE) });
  edit(dir, { 'tests/sum.test.mjs': testFile(TWO) });
  const found = {
    ...NO_REVIEW,
    warnings: [{ path: 'tests/other.test.mjs', kind: 'always_true', detail: 'kept' }],
  };
  // The refactor flag cannot be read, so the count throws where it reads it.
  const task = { ...taskOf(), get refactor() { throw new Error('the task could not be read'); } };
  const review = await gateAndCompare(dir, task, { review: found });
  assert.deepEqual(review.warnings, found.warnings, 'what the review found before the error stays');
  assert.equal(review.runCountNote, 'the task could not be read');
  assert.deepEqual(review.notChecked, []);
  console.log('  ok an error while counting keeps what was found and is recorded as the reason');
}
