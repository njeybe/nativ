// A weakened test when a task completes: a warning that names the file and the change, a changed
// value to check, nothing new for a clean task, and a record that cannot be saved said out loud.
import './helpers/test-home.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { makeTmpRoot } from './helpers/tmp-root.mjs';
import { completeTask } from '../dist/app/index.js';
import { renderComplete } from '../dist/app/task-text.js';
import { reviewTests } from '../dist/core/verifier/test-review.js';
import {
  loadTestReviews, saveTestReview, testReviewsPath,
} from '../dist/core/verifier/test-review-store.js';
import { testReviewLines } from '../dist/core/verifier/test-review-text.js';
import { testsLines } from '../dist/app/evidence-tests.js';

const lines = (...rows) => `${rows.join('\n')}\n`;
const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8' });
const PASS = 'node -e "process.exit(0)"';
const SRC = 'export const add = (a, b) => a + b;\n';
const SRC_REORDERED = 'export const add = (a, b) => b + a;\n';
const JS_ADD = lines("test('adds', () => {", '  assert.equal(add(1, 2), 3);', '});');
const JS_ADD_CHANGED_CRLF = lines("test('adds', () => {", '  assert.equal(add(1, 2), 4);', '});')
  .replace(/\n/g, '\r\n');
const JS_ALWAYS_TRUE = lines("test('adds', () => {", '  assert.equal(1,1);', '});');
const JS_SKIPPED = lines("test.skip('adds', () => {", '  assert.equal(add(1, 2), 3);', '});');
const TASK = {
  id: 'task-1', title: 'Add the sum feature', description: 'Adds a sum function.',
  assignedSubagent: 'backend', dependencies: [], status: 'in_progress', targetFiles: [],
};
const dirs = [];

function writeFiles(dir, files) {
  for (const [file, content] of Object.entries(files)) {
    const full = path.join(dir, file);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, content);
  }
}

// Stages the edits, so they count as the task's changes against its start commit.
function edit(dir, files) {
  writeFiles(dir, files);
  git(dir, 'add', '-A');
}

// A repository with one in-progress task, committed as the start of the task.
function project(task, startFiles = {}) {
  const dir = makeTmpRoot('nativ-test-review-');
  dirs.push(dir);
  const plan = {
    version: '1.0.0', projectName: 'review', lastUpdated: new Date().toISOString(),
    overallStatus: 'in_progress', activeMilestoneId: 'm1',
    milestones: [{ id: 'm1', name: 'One', status: 'in_progress', tasks: [{ ...TASK, ...task }] }],
  };
  writeFiles(dir, {
    '.ai/master_plan.json': JSON.stringify(plan, null, 2),
    'src/math.js': SRC,
    'tests/math.test.js': JS_ADD,
    ...startFiles,
  });
  git(dir, 'init', '-q');
  git(dir, 'config', 'user.email', 't@example.com');
  git(dir, 'config', 'user.name', 'T');
  git(dir, 'config', 'commit.gpgsign', 'false');
  git(dir, 'config', 'core.autocrlf', 'false');
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', 'task start');
  return dir;
}

const readTask = (dir) => JSON.parse(fs.readFileSync(path.join(dir, '.ai', 'master_plan.json'), 'utf8'))
  .milestones[0].tasks[0];
const textOf = (result) => renderComplete(result, 'task-1').lines.map((line) => line.text).join('\n');
const warning = (detail, file = 'tests/a.test.js') => ({ path: file, kind: 'always_true', detail });
const review = (warnings) => ({ baselineRef: null, warnings, expectations: [], notChecked: [] });

// A weakened test under a passing check: the task completes, the warning names the file and the
// line, the terminal shows it and the record keeps it.
async function weakenedWarning() {
  const dir = project({ targetFiles: ['tests/math.test.js'], verificationCommand: PASS });
  edit(dir, { 'tests/math.test.js': JS_ALWAYS_TRUE });
  const result = await completeTask({ taskId: 'task-1', root: dir });
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.equal(result.info.verification.kind, 'passed');
  assert.equal(readTask(dir).status, 'completed');
  const shown = result.info.testReview.join('\n');
  assert.ok(shown.includes('tests/math.test.js line 2: check that can never fail'), shown);
  assert.ok(shown.includes('Will be refused from 4.0.0.'), shown);
  assert.ok(textOf(result).includes('tests/math.test.js line 2'), 'the terminal shows the warning');
  const [record] = loadTestReviews(dir);
  assert.equal(record.taskId, 'task-1');
  assert.equal(record.warnings[0].kind, 'always_true');
  assert.equal(record.warnings[0].path, 'tests/math.test.js');
}

// A changed expected value the plan does not name is listed to check, also for a bypassed check.
async function changedValue() {
  const dir = project({ targetFiles: ['src/math.js'] });
  edit(dir, { 'tests/math.test.js': JS_ADD_CHANGED_CRLF });
  const result = await completeTask({ taskId: 'task-1', root: dir, skipVerify: true });
  assert.equal(result.ok, true, JSON.stringify(result));
  const shown = result.info.testReview.join('\n');
  assert.ok(shown.includes('Expected value changed, please check'), shown);
  const changed = /was 'assert\.equal\(add\(1, 2\), 3\);\r?', now 'assert\.equal\(add\(1, 2\), 4\);\r?'/;
  assert.match(shown, changed);
  assert.ok(!shown.includes('Will be refused'), 'a changed value is not a refusal');
  const text = textOf(result);
  assert.ok(text.includes('Verification skipped via --no-verify'));
  assert.ok(text.includes('Expected value changed, please check'), 'a bypassed check still shows it');
  const [record] = loadTestReviews(dir);
  assert.deepEqual(record.expectations.map((e) => e.review), [true]);
}

// A task that changed no test prints nothing new and still keeps a record with nothing in it.
async function cleanTask() {
  const dir = project({ targetFiles: ['src/math.js'], verificationCommand: PASS });
  edit(dir, { 'src/math.js': SRC_REORDERED });
  const result = await completeTask({ taskId: 'task-1', root: dir });
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.equal(result.info.testReview, undefined, 'a clean task adds no lines');
  assert.ok(!textOf(result).includes('Will be refused'));
  const [record] = loadTestReviews(dir);
  assert.deepEqual([record.warnings, record.expectations, record.notChecked], [[], [], []]);
  assert.deepEqual(record.more, { warnings: 0, expectations: 0, notChecked: 0 });
}

// A record that cannot be saved is said out loud: the task still completes and the warning shows.
async function unsavedRecord() {
  const dir = project({ targetFiles: ['tests/math.test.js'] });
  edit(dir, { 'tests/math.test.js': JS_ALWAYS_TRUE });
  const file = testReviewsPath(dir);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const damaged = '{ "v": 1, "reviews": [';
  fs.writeFileSync(file, damaged);
  const result = await completeTask({ taskId: 'task-1', root: dir, skipVerify: true });
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.equal(readTask(dir).status, 'completed');
  const shown = result.info.testReview.join('\n');
  assert.ok(shown.includes('Could not save the record'), shown);
  assert.ok(shown.includes('check that can never fail'), 'the warning still shows');
  assert.equal(fs.readFileSync(file, 'utf8'), damaged, 'the damaged record is not overwritten');
}

// One record per task: the newest replaces the older, texts are redacted, each list keeps fifty.
async function storedRecords() {
  const dir = project({ targetFiles: ['src/math.js'] });
  saveTestReview(dir, 'task-a', review([warning('first')]), '2027-01-01T00:00:00.000Z');
  saveTestReview(dir, 'task-b', review([warning('other')]), '2027-01-01T00:00:01.000Z');
  const token = warning('token=abcdef123456 second');
  saveTestReview(dir, 'task-a', review([token]), '2027-01-01T00:00:02.000Z');
  const records = loadTestReviews(dir);
  assert.deepEqual(records.map((r) => r.taskId), ['task-b', 'task-a']);
  const detail = records[1].warnings[0].detail;
  assert.ok(detail.endsWith('second'), detail);
  assert.ok(!detail.includes('abcdef123456'), 'a token is redacted before it is stored');
  const many = Array.from({ length: 53 }, (_, i) => warning('check', `tests/f${i}.test.js`));
  saveTestReview(dir, 'task-c', review(many), '2027-01-01T00:00:03.000Z');
  const big = loadTestReviews(dir).find((r) => r.taskId === 'task-c');
  assert.equal(big.warnings.length, 50);
  assert.equal(big.more.warnings, 3);
}

// A skipped check shows the same test review lines as a passed or a bypassed one.
async function skippedCheck() {
  const rendered = renderComplete({
    ok: true,
    task: TASK,
    closed: [],
    info: {
      verification: { kind: 'skipped', taskId: 'task-1' },
      testReview: ['tests/math.test.js line 2: check that can never fail: assert.equal(1,1);'],
    },
  }, 'task-1');
  assert.ok(rendered.lines.map((line) => line.text).join('\n').includes('tests/math.test.js line 2'));
}

// Ten findings at most; the refusal notice still prints, and the rest are named with the evidence.
async function manyFindings() {
  const warnings = Array.from({ length: 12 }, (_, i) => warning('check', `tests/f${i}.test.js`));
  const shown = testReviewLines(review(warnings), 'task-1');
  assert.equal(shown.filter((line) => line.includes('check')).length, 10, shown.join('\n'));
  assert.ok(shown.includes('Will be refused from 4.0.0.'), shown.join('\n'));
  assert.equal(shown.at(-1), 'and 2 more: nativ evidence task-1');
}

// The review fails part way: the weakened test found before the error stays, and the error is the reason.
function reviewErrorKept() {
  const dir = project({ targetFiles: ['src/math.js'] }, { 'tests/other.test.js': JS_ADD });
  edit(dir, { 'tests/math.test.js': JS_ALWAYS_TRUE, 'tests/other.test.js': JS_ADD_CHANGED_CRLF });
  const task = {
    ...TASK, targetFiles: ['src/math.js'], get notes() { throw new Error('the notes could not be read'); },
  };
  const found = reviewTests(dir, dir, task);
  assert.deepEqual(found.warnings.map((w) => w.path), ['tests/math.test.js'], JSON.stringify(found));
  assert.equal(found.skippedReason, 'the notes could not be read');
}

// A task that deletes a file while the plan's retire list is damaged: the review cannot read that
// list, the error is recorded and the finished task still completes.
async function reviewErrorRecorded() {
  const dir = project(
    { targetFiles: ['src/old.js'], verificationCommand: PASS, retiresTests: 'tests/math.test.js' },
    { 'src/old.js': 'export const old = 1;\n' },
  );
  fs.rmSync(path.join(dir, 'src/old.js'));
  git(dir, 'add', '-A');
  const result = await completeTask({ taskId: 'task-1', root: dir });
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.equal(readTask(dir).status, 'completed');
  const [record] = loadTestReviews(dir);
  assert.ok(record.skippedReason?.length > 0, JSON.stringify(record));
}

// Terminal lines are masked like the stored record, also for a value that the line cuts in the middle.
function terminalLinesMasked() {
  const long = `${'a'.repeat(100)} postgres://user:hunter2@db.example/x`;
  const expectation = { path: 'tests/a.test.js', before: long, after: 'x', review: true };
  const withValue = { ...review([warning('token=abcdef123456 second')]), expectations: [expectation] };
  const shown = testReviewLines(withValue, 'task-1').join('\n');
  assert.ok(!shown.includes('abcdef123456'), shown);
  // The cut would leave 'hun' of the password in view unless the value is masked before it.
  assert.ok(!shown.includes('hun'), shown);
  assert.ok(shown.includes('second'), shown);
}

// A task completed with --no-verify keeps the refusals the guard overrode: a deleted test file and an
// added skip are named in the record and the evidence, and the terminal says the refusal was overridden.
async function overriddenRefusals() {
  const dir = project(
    { targetFiles: ['tests/math.test.js', 'tests/other.test.js'] },
    { 'tests/other.test.js': JS_ADD },
  );
  fs.rmSync(path.join(dir, 'tests/other.test.js'));
  edit(dir, { 'tests/math.test.js': JS_SKIPPED });
  const result = await completeTask({ taskId: 'task-1', root: dir, skipVerify: true, humanTerminal: true });
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.ok(result.info.integrityOverride, 'the guard was overridden');
  const [record] = loadTestReviews(dir);
  // A skip is not counted as a test case, so the case count falls with the skip.
  const kept = record.warnings.map((w) => [w.path, w.kind, w.overridden]).sort();
  assert.deepEqual(kept, [
    ['tests/math.test.js', 'cases_removed', true],
    ['tests/math.test.js', 'skipped', true],
    ['tests/other.test.js', 'deleted', true],
  ]);
  const terminal = textOf(result);
  assert.ok(terminal.includes('the refusal was overridden with --no-verify'), terminal);
  assert.ok(!terminal.includes('Will be refused from 4.0.0.'), terminal);
  const evidence = testsLines(record).join('\n');
  assert.ok(evidence.includes('tests/other.test.js') && evidence.includes('tests/math.test.js'), evidence);
  assert.ok(!evidence.includes('No test was weakened'), evidence);
}

// A dropped test script has no warning kind of its own: the override keeps the guard's own detail as
// fewer tests run, marked as overridden.
async function overriddenScript() {
  const manifest = (scripts) => `${JSON.stringify({ scripts }, null, 2)}\n`;
  const dir = project(
    { targetFiles: ['package.json'] },
    { 'package.json': manifest({ test: 'node tests/math.test.js' }) },
  );
  edit(dir, { 'package.json': manifest({ build: 'tsc' }) });
  const result = await completeTask({ taskId: 'task-1', root: dir, skipVerify: true, humanTerminal: true });
  assert.equal(result.ok, true, JSON.stringify(result));
  const [record] = loadTestReviews(dir);
  const kept = record.warnings.map((w) => [w.path, w.kind, w.overridden]);
  assert.deepEqual(kept, [['package.json', 'runs_fewer', true]]);
  assert.match(record.warnings[0].detail, /dropped script 'test'/);
}

const cases = [
  weakenedWarning, changedValue, cleanTask, unsavedRecord, storedRecords, skippedCheck, manyFindings,
  reviewErrorKept, reviewErrorRecorded, terminalLinesMasked, overriddenRefusals, overriddenScript,
];
try {
  for (const run of cases) await run();
} finally {
  for (const dir of dirs) fs.rmSync(dir, { recursive: true, force: true });
}
console.log('test review on completion passed');
