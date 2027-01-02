// The Tests part of the evidence pack: weakened tests, values to check, values changed as planned,
// files nothing can judge, and a task finished before any record existed.
import './helpers/test-home.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { makeTmpRoot } from './helpers/tmp-root.mjs';
import { buildEvidence, renderEvidenceMarkdown } from '../dist/modules/app/index.js';
import { saveTestReview, testReviewsPath } from '../dist/core/verifier/test-review-store.js';
import { testRiskRowsOf, testsLines } from '../dist/app/evidence-tests.js';

const AT = '2027-01-02T10:00:00.000Z';
const dirs = [];
const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8' });

function write(dir, rel, text) {
  const full = path.join(dir, rel);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, text);
}

// A stored record with the lists given; the lists not given are empty, as a clean task stores them.
function recordOf(fields = {}) {
  return {
    taskId: 't1', at: AT, baselineRef: 'a'.repeat(40), warnings: [], expectations: [], notChecked: [],
    more: { warnings: 0, expectations: 0, notChecked: 0 }, ...fields,
  };
}

const change = (file, before, after, review, line) => ({
  path: file, before, after, review, ...(line === undefined ? {} : { line }),
});

const weakened = (file, detail, line) => ({ path: file, kind: 'always_true', detail, ...(line ? { line } : {}) });

// Three findings in one record: a weakened test, two values to check (one with a pipe) and one
// value the plan names, plus three files nothing can judge.
const mixed = recordOf({
  warnings: [weakened('tests/a.test.js', 'check that can never fail: assert.equal(1,1);', 2)],
  expectations: [
    change('tests/b.snap', 'total: 3,', 'total: 4,', true, 4),
    change('tests/c.test.js', 'a | b', null, true),
    change('tests/d.test.js', null, 'expect(2).toBe(2)', false),
  ],
  notChecked: [
    { path: 'spec/a_spec.rb', reason: 'no language reads this kind of file' },
    { path: 'spec/b_spec.rb', reason: 'no language reads this kind of file' },
    { path: 'tests/helper', reason: 'no language reads this kind of file' },
  ],
});

// A record that names nothing: a clean task stores exactly this.
function endToEndReview() {
  return {
    baselineRef: 'b'.repeat(40),
    warnings: [weakened('tests/a.test.js', 'check that can never fail: assert.equal(1,1);', 2)],
    expectations: [change('tests/b.snap', 'total: 3,', 'total: 4,', true, 4)],
    notChecked: [{ path: 'spec/a_spec.rb', reason: 'no language reads this kind of file' }],
  };
}

// Unit: the block's lines for each kind of record.
function blockLines() {
  // A task finished before the record existed says there is no record.
  assert.deepEqual(testsLines(undefined), ['**Tests**: No record of test changes.']);

  // A clean record says nothing was weakened; values changed as planned are counted, not flagged.
  assert.deepEqual(testsLines(recordOf()), ['**Tests**: No test was weakened.']);
  const one = recordOf({ expectations: [change('tests/x.snap', 'a', 'b', false, 1)] });
  assert.deepEqual(testsLines(one), [
    '**Tests**: No test was weakened.', '', '- 1 other expected value changed as planned; the plan names those tests.',
  ]);
  const two = recordOf({
    expectations: [change('tests/x.snap', 'a', 'b', false), change('tests/y.snap', 'c', 'd', false)],
  });
  assert.ok(testsLines(two).includes('- 2 other expected values changed as planned; the plan names those tests.'));

  // Findings: weakened lines, the values to check as a table, then the counts and the files not checked.
  assert.deepEqual(testsLines(mixed), [
    '**Tests**',
    '',
    '- Weakened: `tests/a.test.js` line 2: check that can never fail: assert.equal(1,1);',
    '',
    '**Please check** these expected values, before and after:',
    '',
    '| File | Before | After |',
    '| :--- | :--- | :--- |',
    '| `tests/b.snap` line 4 | `total: 3,` | `total: 4,` |',
    '| `tests/c.test.js` | `a \\| b` | - |',
    '',
    '- 1 other expected value changed as planned; the plan names those tests.',
    '- Test integrity not checked for 3 files: `.rb` (2): `spec/a_spec.rb`, `spec/b_spec.rb`; '
      + 'no extension (1): `tests/helper`.',
  ]);
  console.log('  ✔ the Tests block reads each kind of record');
}

// Unit: a skipped check and counted-but-unlisted items say so, and never call anything intact.
function skippedAndMore() {
  const skipped = recordOf({ skippedReason: 'Test integrity check disabled by profile or testIntegrity: off' });
  assert.deepEqual(testsLines(skipped), [
    '**Tests**',
    '',
    '- Test integrity not checked: Test integrity check disabled by profile or testIntegrity: off',
  ]);
  const more = recordOf({
    warnings: [weakened('tests/a.test.js', 'check that can never fail: assert.equal(1,1);', 2)],
    more: { warnings: 3, expectations: 4, notChecked: 0 },
  });
  const shown = testsLines(more).join('\n');
  assert.ok(shown.includes('- 3 more weakened tests are not listed.'), shown);
  assert.ok(shown.includes('- 4 more changed expected values are not listed.'), shown);
  for (const record of [skipped, more, mixed]) {
    assert.doesNotMatch(testsLines(record).join('\n'), /intact|No test was weakened/i);
  }
  console.log('  ✔ skipped checks and unlisted items are said, never called intact');
}

// Unit: a count that was not compared is its own line; the block still says nothing was weakened.
function runCountLine() {
  const note = 'the check printed no readable test report';
  const counted = recordOf({ runCountNote: note });
  assert.deepEqual(testsLines(counted), [
    '**Tests**: No test was weakened.', '', `- Number of tests: not compared, because ${note}.`,
  ]);
  const withFile = recordOf({
    runCountNote: note, notChecked: [{ path: 'spec/a_spec.rb', reason: 'no language reads this kind of file' }],
  });
  const shown = testsLines(withFile).join('\n');
  assert.ok(shown.includes(`- Number of tests: not compared, because ${note}.`), shown);
  assert.ok(shown.includes('- Test integrity not checked for 1 file: `.rb` (1): `spec/a_spec.rb`.'), shown);
  console.log('  ✔ a count that was not compared is its own line, apart from the files not checked');
}

// Unit: a blank line and a removed line read as words, and a long value is cut so a cell stays short.
function valueCells() {
  const long = 'x'.repeat(130);
  const shown = testsLines(recordOf({
    expectations: [
      change('tests/e.snap', '', 'x', true),
      change('tests/f.snap', 'y', null, true),
      change('tests/g.snap', long, long, true),
    ],
  })).join('\n');
  assert.ok(shown.includes('| `tests/e.snap` | (blank line) | `x` |'), shown);
  assert.ok(shown.includes('| `tests/f.snap` | `y` | - |'), shown);
  const cut = `\`${'x'.repeat(120)}...\``;
  assert.ok(shown.includes(`| \`tests/g.snap\` | ${cut} | ${cut} |`), shown);
  console.log('  ✔ blank and removed values read as words, long values are cut');
}

// Unit: the top list gets the weakened tests and the values to check, and only for completed tasks.
function reviewFirstRows() {
  const rows = testRiskRowsOf([
    { status: 'completed', tests: mixed },
    { status: 'in_progress', tests: mixed },
    { status: 'completed' },
  ]);
  const check = 'Expected value changed, please check';
  assert.deepEqual(rows, [
    {
      level: 'high', place: '`tests/a.test.js` line 2',
      why: 'Weakened: check that can never fail: assert.equal(1,1);',
    },
    { level: 'medium', place: '`tests/b.snap` line 4', why: check },
    { level: 'medium', place: '`tests/c.test.js`', why: check },
  ]);
  console.log('  ✔ the top list takes weakened tests and values to check from completed tasks');
}

// A repository with a plan: the tasks given are in milestone m1, and the start commit is made.
function project(tasks) {
  const dir = makeTmpRoot('nativ-evidence-tests-');
  dirs.push(dir);
  const plan = {
    version: '1.0.0', projectName: 'ev', lastUpdated: AT, overallStatus: 'in_progress',
    activeMilestoneId: 'm1', milestones: [{ id: 'm1', name: 'One', status: 'in_progress', tasks }],
  };
  write(dir, '.ai/master_plan.json', JSON.stringify(plan, null, 2));
  write(dir, 'src/a.ts', 'export const a = 1;\n');
  git(dir, 'init', '-q');
  git(dir, 'config', 'user.email', 't@example.com');
  git(dir, 'config', 'user.name', 'T');
  git(dir, 'config', 'commit.gpgsign', 'false');
  git(dir, 'config', 'core.autocrlf', 'false');
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', 'start');
  return dir;
}

const task = (id, extra = {}) => ({
  id, title: `Title ${id}`, description: '', assignedSubagent: 'backend', dependencies: [],
  targetFiles: [], status: 'completed', completedAt: AT, verificationCommand: 'node -e 0', ...extra,
});

// One task's part of the Markdown: from its heading to the next task's heading, or to the end of the details.
function sectionOf(md, id) {
  const start = md.indexOf(`### ${id}:`);
  const next = md.indexOf('\n### ', start + 1);
  return md.slice(start, next === -1 ? md.indexOf('</details>') : next);
}

// The pack as a reviewer reads it: the tasks' records in the JSON, the block in each completed task,
// the weakened test and the value to check at the top, and a task finished before the record says so.
async function inThePack() {
  const dir = project([
    task('t1'),
    task('t2'),
    task('t3', { status: 'in_progress', completedAt: undefined }),
    task('t4'),
  ]);
  saveTestReview(dir, 't1', endToEndReview(), AT);
  const noCount = 'the check printed no readable test report';
  saveTestReview(dir, 't4', {
    baselineRef: null, warnings: [], expectations: [], notChecked: [], runCountNote: noCount,
  }, AT);
  const res = await buildEvidence({ dir, ids: ['m1'] });
  assert.equal(res.ok, true, JSON.stringify(res));
  assert.equal(res.pack.version, 2, 'the format version stays 2');

  const byId = Object.fromEntries(res.pack.tasks.map((t) => [t.id, t]));
  assert.equal(byId.t1.tests.warnings[0].kind, 'always_true', 'the JSON keeps the stored record');
  assert.equal(byId.t2.tests, undefined, 'no record, no field');

  const md = renderEvidenceMarkdown(res.pack);
  const t1 = sectionOf(md, 't1');
  assert.ok(t1.includes('- Weakened: `tests/a.test.js` line 2: check that can never fail: assert.equal(1,1);'), t1);
  assert.ok(t1.includes('| `tests/b.snap` line 4 | `total: 3,` | `total: 4,` |'), t1);
  assert.ok(t1.includes('- Test integrity not checked for 1 file: `.rb` (1): `spec/a_spec.rb`.'), t1);
  assert.doesNotMatch(t1, /intact|No test was weakened/i);
  assert.ok(t1.indexOf('**Gate**') < t1.indexOf('**Tests**') && t1.indexOf('**Tests**') < t1.indexOf('**Scope**'),
    'the block comes after the combined check and before the scope');
  assert.ok(sectionOf(md, 't2').includes('**Tests**: No record of test changes.'), 'a task without a record says so');
  assert.ok(sectionOf(md, 't4').includes('**Tests**: No test was weakened.'));
  assert.ok(sectionOf(md, 't4').includes(`- Number of tests: not compared, because ${noCount}.`));
  assert.ok(!sectionOf(md, 't3').includes('**Tests**'), 'an unfinished task has no block');

  assert.ok(md.includes('**Review these first** (1 high, 1 medium, 0 low risk):'), md);
  const topRow = '| 🔴 high | `tests/a.test.js` line 2 | '
    + 'Weakened: check that can never fail: assert.equal(1,1); |';
  assert.ok(md.includes(topRow), md);
  assert.ok(md.includes('| 🟠 medium | `tests/b.snap` line 4 | Expected value changed, please check |'), md);
  console.log('  ✔ the pack shows the block per task, the top list and the JSON record');
}

// A record file that cannot be read stops the pack, so a missing record never reads as none.
async function damagedRecords() {
  const dir = project([task('t1')]);
  const file = testReviewsPath(dir);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, '{ "v": 1, "reviews": [');
  const res = await buildEvidence({ dir, ids: ['m1'] });
  assert.equal(res.ok, false);
  assert.equal(res.code, 'bad_test_reviews', JSON.stringify(res));
  assert.equal(fs.readFileSync(file, 'utf8'), '{ "v": 1, "reviews": [', 'the pack does not write the record');
  console.log('  ✔ a damaged record stops the pack instead of reading as none');
}

try {
  blockLines();
  valueCells();
  skippedAndMore();
  runCountLine();
  reviewFirstRows();
  await inThePack();
  await damagedRecords();
} finally {
  for (const dir of dirs) fs.rmSync(dir, { recursive: true, force: true });
}
console.log('evidence test changes passed');
