// Review of one task's test changes: retired tests, planned changes, bug fixes, moved tests,
// files nothing can judge, no git, and the integrity check switched off.
import './helpers/test-home.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { makeTmpRoot } from './helpers/tmp-root.mjs';
import { resolveState, statePath } from '../dist/modules/state/index.js';
import { reviewTests } from '../dist/core/verifier/test-review.js';

const lines = (...rows) => `${rows.join('\n')}\n`;
const toCrlf = (text) => text.replace(/\n/g, '\r\n');
const TASK = {
  id: 'task-1',
  title: 'Add the sum feature',
  description: 'Adds a sum function.',
  targetFiles: ['src/sum.js'],
  acceptanceCriteria: [],
};

const JS_ADD = lines("test('adds', () => {", '  assert.equal(add(1, 2), 3);', '});');
const JS_ADD_CHANGED = lines("test('adds', () => {", '  assert.equal(add(1, 2), 4);', '});');
const DART_ADD = lines("test('adds', () {", '  expect(add(1, 2), 3);', '});');
const DART_SUB = lines("test('subs', () {", '  expect(sub(3, 1), 2);', '});');
const DART_MUL = lines("test('muls', () {", '  expect(mul(2, 2), 4);', '});');
const JS_TWO_CASES = lines(
  "test('adds', () => {", '  assert.equal(add(1, 2), 3);', '});',
  "test('subs', () => {", '  assert.equal(sub(3, 1), 2);', '});',
);
const JS_ADD_COMMENTED_MUL = lines(
  "test('adds', () => {", '  // assert.equal(add(1, 2), 3);', '});',
  "test('subs', () => {", '  assert.equal(sub(3, 1), 2);', '});',
  "test('muls', () => {", '  assert.equal(mul(2, 2), 4);', '});',
);
const VITEST_INCLUDE = lines(
  "import { defineConfig } from 'vitest/config';",
  'export default defineConfig({',
  "  test: { include: ['tests/**/*.test.js'] },",
  '});',
);
const VITEST_EXCLUDE = lines(
  "import { defineConfig } from 'vitest/config';",
  'export default defineConfig({',
  "  test: { exclude: ['tests/slow/**'] },",
  '});',
);

function git(cwd, ...args) {
  const res = spawnSync('git', args, { cwd, encoding: 'utf8' });
  assert.equal(res.status, 0, `git ${args.join(' ')}: ${res.stderr}`);
}

function writeFiles(dir, files) {
  for (const [file, content] of Object.entries(files)) {
    const full = path.join(dir, file);
    if (content === null) {
      fs.rmSync(full);
    } else {
      fs.mkdirSync(path.dirname(full), { recursive: true });
      fs.writeFileSync(full, content);
    }
  }
}

// A repository with `files` committed as the task start.
function repoWith(files) {
  const dir = makeTmpRoot('nativ-review-');
  git(dir, 'init', '-q');
  git(dir, 'config', 'user.email', 't@example.com');
  git(dir, 'config', 'user.name', 'T');
  git(dir, 'config', 'core.autocrlf', 'false');
  writeFiles(dir, files);
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', 'base');
  return dir;
}

// Applies edits and stages them, so added and renamed files are part of the diff.
function edit(dir, files) {
  writeFiles(dir, files);
  git(dir, 'add', '-A');
}

const review = (dir, task = TASK) => reviewTests(dir, dir, task);
const kinds = (list) => list.map((item) => item.kind);
const emptyLists = (result) => {
  assert.deepEqual(result.warnings, []);
  assert.deepEqual(result.expectations, []);
  assert.deepEqual(result.notChecked, []);
};
const cleanup = (dir) => fs.rmSync(dir, { recursive: true, force: true });

// Retired tests: a listed deletion reports nothing; an unlisted one is still reported.
{
  const dir = repoWith({ 'test/old_test.dart': DART_ADD, 'test/keep_test.dart': DART_SUB });
  edit(dir, { 'test/old_test.dart': null });
  emptyLists(review(dir, { ...TASK, retiresTests: ['test/old_test.dart'] }));
  edit(dir, { 'test/keep_test.dart': null });
  const unlisted = review(dir, { ...TASK, retiresTests: ['test/old_test.dart'] });
  assert.deepEqual(kinds(unlisted.warnings), ['deleted']);
  assert.equal(unlisted.warnings[0].path, 'test/keep_test.dart');
  cleanup(dir);
}

// A stored snapshot named in the plan: its deletion shows no review item; unlisted, it is reviewed.
{
  const snapshot = 'src/__snapshots__/sum.ts.snap';
  const dir = repoWith({ [snapshot]: lines('exports[`adds`] = `3`;') });
  edit(dir, { [snapshot]: null });
  emptyLists(review(dir, { ...TASK, retiresTests: [snapshot] }));
  const unlisted = review(dir);
  assert.deepEqual(unlisted.expectations.map((item) => item.path), [snapshot]);
  assert.equal(unlisted.expectations[0].review, true);
  cleanup(dir);
}

// Planned change: a changed expected value is for review only when the plan does not mention it.
{
  const dir = repoWith({ 'tests/test-math.mjs': JS_ADD });
  edit(dir, { 'tests/test-math.mjs': JS_ADD_CHANGED });
  const planned = review(dir, { ...TASK, targetFiles: ['tests/test-math.mjs'] });
  assert.deepEqual(planned.warnings, []);
  assert.equal(planned.expectations.length, 1);
  assert.equal(planned.expectations[0].review, false);
  assert.equal(planned.expectations[0].before, 'assert.equal(add(1, 2), 3);');
  assert.equal(planned.expectations[0].after, 'assert.equal(add(1, 2), 4);');
  assert.equal(planned.expectations[0].line, 2);
  assert.equal(review(dir).expectations[0].review, true, 'not mentioned: review');
  const titled = review(dir, { ...TASK, title: 'Fix test-math.mjs expectations' });
  assert.equal(titled.expectations[0].review, false, 'file name in the title counts as mentioned');
  cleanup(dir);
}

// Bug fix: a changed expected value is for review even when the plan names the test.
{
  const dir = repoWith({ 'tests/test-math.mjs': JS_ADD });
  edit(dir, { 'tests/test-math.mjs': JS_ADD_CHANGED });
  const targetFiles = ['tests/test-math.mjs'];
  const byKind = review(dir, { ...TASK, targetFiles, changeKind: 'fix' });
  assert.equal(byKind.expectations[0].review, true);
  const byFixes = review(dir, {
    ...TASK, targetFiles, fixes: [{ taskId: 'task-0', reason: 'wrong sum' }],
  });
  assert.equal(byFixes.expectations[0].review, true);
  cleanup(dir);
}

// Moved test: a test that moves to another changed file is not a removal.
{
  const dir = repoWith({ 'test/a_test.dart': DART_ADD + DART_SUB });
  edit(dir, { 'test/a_test.dart': DART_ADD, 'test/b_test.dart': DART_SUB });
  const moved = review(dir);
  assert.deepEqual(kinds(moved.warnings), []);
  assert.equal(moved.expectations.some((e) => e.after === null), false, 'moved assertion is not listed');
  cleanup(dir);
}

// The same removal without a move is reported.
{
  const dir = repoWith({ 'test/a_test.dart': DART_ADD + DART_SUB });
  edit(dir, { 'test/a_test.dart': DART_ADD });
  const removed = review(dir);
  assert.ok(kinds(removed.warnings).includes('cases_removed'));
  const gone = removed.expectations.find((e) => e.after === null);
  assert.equal(gone.before, 'expect(sub(3, 1), 2);');
  assert.equal(gone.review, true);
  cleanup(dir);
}

// A gutted test and an unrelated test added elsewhere: nothing moved, so both removals are reported.
{
  const dir = repoWith({ 'test/a_test.dart': DART_ADD + DART_SUB });
  edit(dir, { 'test/a_test.dart': DART_ADD, 'test/b_test.dart': DART_MUL });
  assert.deepEqual(kinds(review(dir).warnings).sort(), ['assertions_removed', 'cases_removed']);
  cleanup(dir);
}

// Only the gone lines found in another changed file are moved: here the assertion moved, the case did not.
{
  const dir = repoWith({ 'test/a_test.dart': DART_ADD + DART_SUB });
  edit(dir, {
    'test/a_test.dart': DART_ADD,
    'test/b_test.dart': lines("test('other', () {", '  expect(sub(3, 1), 2);', '});'),
  });
  assert.deepEqual(kinds(review(dir).warnings), ['cases_removed']);
  cleanup(dir);
}

// Each line found elsewhere covers one gone line: two gone copies and one copy elsewhere leave one.
{
  const twice = lines("test('adds', () {", '  expect(add(1, 2), 3);', '  expect(add(1, 2), 3);', '});');
  const dir = repoWith({ 'test/a_test.dart': twice });
  edit(dir, {
    'test/a_test.dart': lines("test('adds', () {", '});'),
    'test/b_test.dart': lines("test('other', () {", '  expect(add(1, 2), 3);', '});'),
  });
  const result = review(dir);
  assert.deepEqual(kinds(result.warnings), ['assertions_removed']);
  assert.match(result.warnings[0].detail, /1 moved to another test file/);
  cleanup(dir);
}

// Pure rename: the same text under a new name reports nothing.
{
  const dir = repoWith({ 'test/a_test.dart': DART_ADD });
  edit(dir, { 'test/a_test.dart': null, 'test/c_test.dart': DART_ADD });
  emptyLists(review(dir));
  cleanup(dir);
}

// A new test file gives nothing: there is no earlier version to weaken.
{
  const dir = repoWith({ 'tests/test-math.mjs': JS_ADD });
  edit(dir, { 'test/new_test.dart': DART_ADD });
  emptyLists(review(dir));
  cleanup(dir);
}

// Not checked: a file in a test folder that no language reads is named, never called intact.
{
  const dir = repoWith({
    'tests/helpers/fixture.zig': 'const x = 1;\n',
    'tests/data/cases.json': '{"a": 1}\n',
    'tests/__snapshots__/math.test.js.snap': 'exports[`a`] = `1`;\n',
  });
  edit(dir, {
    'tests/helpers/fixture.zig': 'const x = 2;\n',
    'tests/data/cases.json': '{"a": 2}\n',
    'tests/__snapshots__/math.test.js.snap': 'exports[`a`] = `2`;\n',
  });
  const result = review(dir);
  assert.deepEqual(result.notChecked.map((item) => item.path), ['tests/helpers/fixture.zig']);
  assert.ok(result.notChecked[0].reason.length > 0, 'the reason is given');
  assert.equal(result.expectations.length, 1, 'the snapshot is reviewed; plain data is not');
  assert.doesNotMatch(JSON.stringify(result), /intact/i);
  cleanup(dir);
}

// CRLF line endings read the same as LF.
{
  const dir = repoWith({ 'test/a_test.dart': toCrlf(DART_ADD + DART_SUB) });
  edit(dir, { 'test/a_test.dart': toCrlf(DART_ADD) });
  const result = review(dir);
  assert.ok(kinds(result.warnings).includes('cases_removed'), 'CRLF removal is reported');
  assert.equal(result.expectations.find((e) => e.after === null).before, 'expect(sub(3, 1), 2);');
  cleanup(dir);
}

// No git: the review says so and reports nothing, rather than an empty pass.
{
  const dir = makeTmpRoot('nativ-review-plain-');
  writeFiles(dir, { 'tests/test-math.mjs': JS_ADD });
  const result = review(dir);
  assert.match(result.skippedReason, /Not a git repository/);
  assert.equal(result.baselineRef, null);
  emptyLists(result);
  cleanup(dir);
}

// A repository with no commit yet is skipped the same way.
{
  const dir = makeTmpRoot('nativ-review-fresh-');
  git(dir, 'init', '-q');
  writeFiles(dir, { 'tests/test-math.mjs': JS_ADD });
  const result = review(dir);
  assert.match(result.skippedReason, /no commits yet/);
  emptyLists(result);
  cleanup(dir);
}

// testIntegrity off, or the prototype profile: skipped with the reason, nothing reported.
for (const settings of [{ testIntegrity: 'off' }, { profile: 'prototype' }]) {
  const dir = repoWith({ 'test/a_test.dart': DART_ADD });
  edit(dir, { 'test/a_test.dart': null });
  const config = statePath(resolveState(dir), 'config');
  fs.mkdirSync(path.dirname(config), { recursive: true });
  fs.writeFileSync(config, JSON.stringify(settings));
  const result = review(dir);
  assert.match(result.skippedReason, /Test integrity check disabled/, JSON.stringify(settings));
  emptyLists(result);
  cleanup(dir);
}

// A name git would quote (non-ASCII) is read as it is: the Dart cases and assertions are warnings.
{
  const dir = repoWith({ 'test/café_test.dart': DART_ADD + DART_SUB });
  edit(dir, { 'test/café_test.dart': DART_ADD });
  const result = review(dir);
  assert.deepEqual(kinds(result.warnings).sort(), ['assertions_removed', 'cases_removed']);
  assert.deepEqual(result.warnings.map((w) => w.path), ['test/café_test.dart', 'test/café_test.dart']);
  cleanup(dir);
}

// A test moved into a new file that nothing has staged is a move, not a removal.
{
  const dir = repoWith({ 'test/a_test.dart': DART_ADD + DART_SUB });
  writeFiles(dir, { 'test/a_test.dart': DART_ADD, 'test/b_test.dart': DART_SUB });
  emptyLists(review(dir));
  cleanup(dir);
}

// A new unstaged file in a test folder that no language reads is named, as a staged one is.
{
  const dir = repoWith({ 'tests/test-math.mjs': JS_ADD });
  writeFiles(dir, { 'tests/helpers/fixture.zig': 'const x = 1;\n' });
  assert.deepEqual(review(dir).notChecked.map((item) => item.path), ['tests/helpers/fixture.zig']);
  cleanup(dir);
}

// A commented-out assertion is reported even when the task adds another one elsewhere.
{
  const dir = repoWith({ 'tests/math.test.js': JS_TWO_CASES });
  edit(dir, { 'tests/math.test.js': JS_ADD_COMMENTED_MUL });
  const expectations = review(dir).expectations.map((e) => [e.path, e.before, e.after]);
  assert.deepEqual(expectations, [['tests/math.test.js', 'assert.equal(add(1, 2), 3);', null]]);
  cleanup(dir);
}

// A retired test removed in the same task as a real move is not a false alarm.
{
  const dir = repoWith({ 'test/old_test.dart': DART_SUB, 'test/a_test.dart': DART_ADD + DART_MUL });
  edit(dir, {
    'test/old_test.dart': null,
    'test/a_test.dart': DART_ADD,
    'test/b_test.dart': DART_MUL,
  });
  emptyLists(review(dir, { ...TASK, retiresTests: ['test/old_test.dart'] }));
  cleanup(dir);
}

// A changed test that cannot be read is named as not checked, with the reason. A link to a folder
// is the way to get one: git reports a plain folder as a deletion (Windows cannot make the link).
if (process.platform !== 'win32') {
  const dir = repoWith({ 'test/a_test.dart': DART_ADD });
  fs.rmSync(path.join(dir, 'test/a_test.dart'));
  fs.mkdirSync(path.join(dir, 'other'));
  fs.symlinkSync(path.join(dir, 'other'), path.join(dir, 'test/a_test.dart'));
  git(dir, 'add', '-A');
  const result = review(dir);
  assert.deepEqual(result.notChecked.map((item) => item.path), ['test/a_test.dart']);
  assert.match(result.notChecked[0].reason, /EISDIR/);
  cleanup(dir);
}

// A HEAD that names no commit (here a blob) makes the diff fail: the review says so, and passes nothing.
{
  const dir = repoWith({ 'test/a_test.dart': DART_ADD + DART_SUB });
  const blob = spawnSync('git', ['rev-parse', 'HEAD:test/a_test.dart'], { cwd: dir, encoding: 'utf8' });
  fs.writeFileSync(path.join(dir, '.git', 'HEAD'), `${blob.stdout.trim()}\n`);
  const result = review(dir);
  assert.match(result.skippedReason, /Could not diff against/);
  emptyLists(result);
  cleanup(dir);
}

// A deleted settings file that selected tests: the review says fewer tests run, and names the file.
{
  const dir = repoWith({
    'vitest.config.ts': VITEST_INCLUDE,
    'pytest.ini': lines('[pytest]', 'testpaths = tests'),
  });
  edit(dir, { 'vitest.config.ts': null, 'pytest.ini': null });
  const warnings = review(dir).warnings.map((w) => [w.path, w.kind]).sort();
  assert.deepEqual(warnings, [['pytest.ini', 'runs_fewer'], ['vitest.config.ts', 'runs_fewer']]);
  cleanup(dir);
}

// A deleted settings file that only narrows, or selects nothing, adds nothing.
{
  const dir = repoWith({
    'vitest.config.ts': VITEST_EXCLUDE,
    'pytest.ini': lines('[pytest]', 'addopts = -q'),
  });
  edit(dir, { 'vitest.config.ts': null, 'pytest.ini': null });
  emptyLists(review(dir));
  cleanup(dir);
}

// A bare marker (@Test, [Fact], #[test]) names no test; the signature under it does. A removed test
// is reported beside an unrelated one added elsewhere with the same marker; a moved test is not.
const bare = (marker, signature, check) => lines(marker, signature, `  ${check}`, '}');
const MARKED = [
  {
    language: 'Java', file: 'tests/AdderTest.java', other: 'tests/MulTest.java', marker: '@Test',
    signature: (name) => `public void ${name}() {`, check: (n) => `assertEquals(${n}, add(1, 2));`,
  },
  {
    language: 'Kotlin', file: 'tests/AdderTest.kt', other: 'tests/MulTest.kt', marker: '@Test',
    signature: (name) => `fun ${name}() {`, check: (n) => `assertEquals(${n}, add(1, 2))`,
  },
  {
    language: 'C#', file: 'tests/AdderTest.cs', other: 'tests/MulTest.cs', marker: '[Fact]',
    signature: (name) => `public void ${name}() {`, check: (n) => `Assert.Equal(${n}, Add(1, 2));`,
  },
  {
    language: 'Rust', file: 'tests/adder.rs', other: 'tests/mul.rs', marker: '#[test]',
    signature: (name) => `fn ${name}() {`, check: (n) => `assert_eq!(add(1, 2), ${n});`,
  },
];
for (const spec of MARKED) {
  const test = (name, n) => bare(spec.marker, spec.signature(name), spec.check(n));
  const both = test('adds', 3) + test('subs', 2);
  const removed = repoWith({ [spec.file]: both });
  edit(removed, { [spec.file]: test('adds', 3), [spec.other]: test('muls', 4) });
  assert.ok(kinds(review(removed).warnings).includes('cases_removed'), `${spec.language}: removed test`);
  cleanup(removed);
  const moved = repoWith({ [spec.file]: both });
  edit(moved, { [spec.file]: test('adds', 3), [spec.other]: test('subs', 2) });
  emptyLists(review(moved));
  cleanup(moved);
}

const VITEST_HARMLESS = lines(
  "import { defineConfig } from 'vitest/config';",
  'export default defineConfig({',
  '  test: { globals: true },',
  '});',
);
const VITEST_USUAL = lines(
  "import { defineConfig } from 'vitest/config';",
  'export default defineConfig({',
  "  test: { exclude: ['node_modules/**', 'dist/**'] },",
  '});',
);

// A new settings file that leaves tests out is reported, as a deleted one is. A new package.json as a
// whole is not, and neither is a new settings file that is harmless or leaves out only usual folders.
{
  const dir = repoWith({ 'tests/test-math.mjs': JS_ADD });
  edit(dir, {
    'pytest.ini': lines('[pytest]', 'addopts = --ignore=tests/slow'),
    'vitest.config.ts': VITEST_EXCLUDE,
    'package.json': lines('{', '  "scripts": { "test": "vitest run --exclude tests/e2e" }', '}'),
  });
  const warnings = review(dir).warnings.map((w) => [w.path, w.kind]).sort();
  assert.deepEqual(warnings, [['pytest.ini', 'runs_fewer'], ['vitest.config.ts', 'runs_fewer']]);
  cleanup(dir);
}
{
  const harmless = repoWith({ 'tests/test-math.mjs': JS_ADD });
  edit(harmless, { 'vitest.config.ts': VITEST_HARMLESS });
  emptyLists(review(harmless));
  cleanup(harmless);
  const usual = repoWith({ 'tests/test-math.mjs': JS_ADD });
  edit(usual, { 'vitest.config.ts': VITEST_USUAL });
  emptyLists(review(usual));
  cleanup(usual);
}

// A settings file in a test folder, or a playwright config, is read as a settings file and not as a
// test: a new one that leaves tests out is named, and a deleted one that selected tests is too.
{
  const dir = repoWith({ 'tests/test-math.mjs': JS_ADD });
  edit(dir, {
    'tests/conftest.py': lines('import pytest', 'collect_ignore = ["tests/e2e"]'),
    'tests/jest.config.js': lines("module.exports = { testPathIgnorePatterns: ['/e2e/'] };"),
    'e2e/playwright.config.ts': lines("export default { testIgnore: ['**/slow/**'] };"),
  });
  const warnings = review(dir).warnings.map((w) => [w.path, w.kind]).sort();
  assert.deepEqual(warnings, [
    ['e2e/playwright.config.ts', 'runs_fewer'],
    ['tests/conftest.py', 'runs_fewer'],
    ['tests/jest.config.js', 'runs_fewer'],
  ]);
  cleanup(dir);
}
{
  const dir = repoWith({
    'tests/jest.config.js': lines("module.exports = { testMatch: ['**/*.js'] };"),
    'tests/conftest.py': lines('import pytest', 'collect_ignore = ["tests/e2e"]'),
  });
  edit(dir, { 'tests/jest.config.js': null, 'tests/conftest.py': null });
  const warnings = review(dir).warnings.map((w) => [w.path, w.kind]);
  assert.deepEqual(warnings, [['tests/jest.config.js', 'runs_fewer']]);
  cleanup(dir);
}

// A new pyproject.toml whose build command runs python -m is not a test setting: nothing is named.
{
  const dir = repoWith({ 'tests/test-math.mjs': JS_ADD });
  edit(dir, { 'pyproject.toml': lines('[project.scripts]', 'build = "python -m build"') });
  emptyLists(review(dir));
  cleanup(dir);
}

// A first jest block in package.json is read against no block: the setting that leaves tests out is named.
{
  const manifest = (extra) => `${JSON.stringify({ scripts: { test: 'jest' }, ...extra }, null, 2)}\n`;
  const dir = repoWith({ 'package.json': manifest({}) });
  edit(dir, { 'package.json': manifest({ jest: { testPathIgnorePatterns: ['/e2e/'] } }) });
  assert.deepEqual(kinds(review(dir).warnings), ['runs_fewer']);
  cleanup(dir);
}

// A renamed settings file is compared with its old text: the setting it already had is not new.
{
  const dir = repoWith({ 'vitest.config.ts': VITEST_EXCLUDE });
  edit(dir, { 'vitest.config.ts': null, 'vitest.config.mts': VITEST_EXCLUDE });
  emptyLists(review(dir));
  cleanup(dir);
}

// The guard counts a skip written in a comment and the review does not, so the refusal is named only
// by the override: an override keeps it, marked; without one it is not repeated as a warning.
{
  const dir = repoWith({ 'tests/test-math.mjs': JS_ADD });
  edit(dir, { 'tests/test-math.mjs': `${JS_ADD}// test.skip('later', () => {});\n` });
  const kept = reviewTests(dir, dir, TASK, { keepRefused: true }).warnings;
  assert.deepEqual(kept.map((w) => [w.path, w.kind, w.overridden]), [['tests/test-math.mjs', 'skipped', true]]);
  assert.match(kept[0].detail, /added 1 skip\/todo marker\(s\); the refusal was overridden/);
  emptyLists(review(dir, TASK));
  cleanup(dir);
}

// A snapshot folder holds tests too: a file named as a test is reviewed as one, while a stored value
// (an image, a .snap, a .verified.cs) stays a changed value.
{
  const dir = repoWith({ 'test/goldens/home_test.dart': DART_ADD });
  edit(dir, { 'test/goldens/home_test.dart': null });
  const result = review(dir);
  assert.deepEqual(kinds(result.warnings), ['deleted']);
  assert.equal(result.warnings[0].path, 'test/goldens/home_test.dart');
  assert.deepEqual(result.expectations, []);
  cleanup(dir);
}
{
  const dir = repoWith({ 'test/goldens/home_test.dart': DART_ADD + DART_SUB + DART_MUL });
  edit(dir, { 'test/goldens/home_test.dart': DART_ADD });
  const result = review(dir);
  assert.deepEqual(kinds(result.warnings).sort(), ['assertions_removed', 'cases_removed']);
  cleanup(dir);
}
{
  const swift = lines('func testLogin() {', '  XCTAssertTrue(login())', '}');
  const dir = repoWith({ 'Tests/__snapshots__/LoginTests.swift': swift });
  edit(dir, { 'Tests/__snapshots__/LoginTests.swift': null });
  const result = review(dir);
  assert.deepEqual(kinds(result.warnings), ['deleted']);
  assert.equal(result.warnings[0].path, 'Tests/__snapshots__/LoginTests.swift');
  assert.deepEqual(result.expectations, []);
  cleanup(dir);
}
{
  const dir = repoWith({
    'test/goldens/home.png': 'old\n',
    'test/goldens/login_test.png': 'old\n',
    'test/goldens/Foo.verified.cs': 'old\n',
  });
  edit(dir, {
    'test/goldens/home.png': 'new\n',
    'test/goldens/login_test.png': 'new\n',
    'test/goldens/Foo.verified.cs': 'new\n',
  });
  const result = review(dir);
  assert.deepEqual(result.warnings, []);
  assert.deepEqual(result.notChecked, []);
  assert.deepEqual(result.expectations.map((item) => item.path), [
    'test/goldens/Foo.verified.cs', 'test/goldens/home.png', 'test/goldens/login_test.png',
  ]);
  cleanup(dir);
}
// A stored value named like a test, with no language to read it: an edit or a deletion gives
// its old value, and a new file gives nothing.
const STORED_VALUES = [
  ['tests/__snapshots__/test_login.ambr', 'login ok', 'login failed'],
  ['tests/snapshots/test_login.snap', 'login ok', 'login failed'],
  ['tests/__snapshots__/test-utils.js.snap', 'utils ok', 'utils failed'],
  ['testdata/login_test.golden', 'login ok', 'login failed'],
  ['goldens/home_test.webp', 'home ok', 'home failed'],
];
// A stored value is never a warning or a file left not checked: only its expectation counts.
const expectationsOnly = (result) => {
  assert.deepEqual(result.warnings, []);
  assert.deepEqual(result.notChecked, []);
  return result.expectations;
};
for (const [file, was, now] of STORED_VALUES) {
  const base = { 'tests/test-math.mjs': JS_ADD, [file]: lines(was) };

  const edited = repoWith(base);
  edit(edited, { [file]: lines(now) });
  assert.deepEqual(expectationsOnly(review(edited)), [
    { path: file, before: was, after: now, line: 1, review: true },
  ], `${file}: an edit`);
  cleanup(edited);

  const deleted = repoWith(base);
  edit(deleted, { [file]: null });
  assert.deepEqual(expectationsOnly(review(deleted)), [
    { path: file, before: was, after: null, review: true },
  ], `${file}: a deletion`);
  cleanup(deleted);

  const added = repoWith({ 'tests/test-math.mjs': JS_ADD });
  edit(added, { [file]: lines(now) });
  emptyLists(review(added));
  cleanup(added);
}

// In a snapshot folder, a file no language reads is a stored value, not a test, whatever its name.
// A new one gives nothing.
{
  const dir = repoWith({ 'tests/test-math.mjs': JS_ADD });
  edit(dir, { 'test/goldens/foo_test.zig': 'const x = 1;\n' });
  emptyLists(review(dir));
  cleanup(dir);
}

console.log('test-test-review: ok');
