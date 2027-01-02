// Language counts: each language file counts every test file the way the old single list did.
import './helpers/test-home.mjs';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { TestIntegrityGuard, isTestFile, measureTestSuite } from '../dist/governor/test-integrity.js';
import { languageOf, loadShippedLanguages } from '../dist/core/languages/language-loader.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const shipped = loadShippedLanguages();

// Frozen copy of the rules before the language files. Do not edit: this is the old side.
const OLD_TEST_CODE_EXTENSION = /\.(?:[cm]?[jt]sx?|py|go|rb|java|kt|cs|php)$/i;

function oldIsTestFile(file) {
  const p = file.replace(/\\/g, '/');
  if (!OLD_TEST_CODE_EXTENSION.test(p) || /(^|\/)node_modules\//.test(p)) return false;
  return (
    /(^|\/)(?:__tests__|tests?|specs?)\//i.test(p) ||
    /[._-](?:test|spec)\.[a-z]+$/i.test(p) ||
    /(^|\/)test[_-][^/]+$/i.test(p)
  );
}

// Frozen copy of the one list that used to count every file in every language.
function oldMeasure(source) {
  const count = (re) => (source.match(re) || []).length;
  return {
    assertions:
      count(/(?<![.\w])(?:assert(?:\.[A-Za-z]+)*|expect|self\.assert[A-Za-z]*|t\.(?:is|ok|not|truthy|falsy|equal|deepEqual|true|false|throws|throwsAsync|notThrows|regex|snapshot|like))\s*\(/g) +
      count(/^\s*assert\s+(?!\()/gm),
    testCases:
      count(/(?<![.\w])(?:it|test|describe|suite|context)(?:\.(?:each|concurrent|serial))?\s*\(/g) +
      count(/^\s*(?:async\s+)?def\s+test_/gm) +
      count(/^func\s+Test[A-Z_]/gm),
    skipped: count(
      /(?<![.\w])(?:it|test|describe|suite|context)\.(?:skip|todo)\s*\(|(?<![.\w])x(?:it|test|describe)\s*\(|@pytest\.mark\.skip|\bt\.Skip(?:Now|f)?\(/g,
    ),
    focused: count(/(?<![.\w])(?:it|test|describe|suite|context)\.only\s*\(|(?<![.\w])f(?:it|describe)\s*\(/g),
  };
}

// One short sample per language, all code of that language. Kinds are what its test frameworks
// use; focus is left out where none of them has one.
const javascriptSample = [
  "describe('math', () => {",
  "  it('adds', () => { expect(1 + 1).toBe(2); assert.equal(2, 2); t.is(1, 1); });",
  "  it('is ready', () => { self.assertReady(x); });",
  "  test.each([1])('n', () => {});",
  "  it.skip('later', () => {});",
  "  xit('old', () => {});",
  "  it.only('focus', () => {});",
  "  fit('focus too', () => {});",
  '});',
].join('\n');
const pythonSample = [
  'import pytest',
  'import unittest',
  '',
  'class TestMath(unittest.TestCase):',
  '    def test_adds(self):',
  '        self.assertEqual(1 + 1, 2)',
  '        assert 2 == 2',
  '        assert (3 == 3)',
  '',
  '@pytest.mark.skip(reason="later")',
  'def test_skipped():',
  '    pass',
].join('\n');
const goSample = [
  'package math',
  '',
  'import (',
  '\t"testing"',
  '',
  '\t"github.com/stretchr/testify/assert"',
  ')',
  '',
  'func TestAdds(t *testing.T) {',
  '\tassert.Equal(t, 2, 1+1)',
  '\tself.assertReady(x)',
  '\tt.Skip("later")',
  '}',
].join('\n');
const rubySample = [
  'require "minitest/autorun"',
  '',
  'class MathTest < Minitest::Test',
  '  def test_adds',
  '    assert 2 == 2',
  '    assert(1 + 1 == 2)',
  '    expect(1 + 1).to eq(2)',
  '    self.assertReady(x)',
  '  end',
  '',
  '  xit("later") { }',
  '  fit("focus") { }',
  'end',
].join('\n');
const javaSample = [
  'import static org.junit.jupiter.api.Assertions.*;',
  '',
  'class MathTest {',
  '  void checksAdds() {',
  '    assert 1 + 1 == 2;',
  '    assert (2 == 2);',
  '    self.assertReady(x);',
  '  }',
  '}',
].join('\n');
const kotlinSample = [
  'class MathSpec : FunSpec({',
  '  test("adds") {',
  '    assert(1 + 1 == 2)',
  '    expect(2) { 1 + 1 }',
  '    self.assertReady(x)',
  '  }',
  '  xtest("later") { }',
  '})',
].join('\n');
const csharpSample = [
  'using Xunit;',
  '',
  'public class MathTests',
  '{',
  '    [Fact]',
  '    public void AddsNumbers()',
  '    {',
  '        Assert.Equal(2, 1 + 1);',
  '        self.assertReady(x);',
  '    }',
  '}',
].join('\n');
const phpSample = [
  '<?php',
  '',
  "it('adds', function () {",
  '    assert(1 + 1 === 2);',
  '    expect(1 + 1)->toBe(2);',
  '});',
].join('\n');

const SAMPLES = [
  {
    id: 'javascript',
    file: 'tests/sample.js',
    source: javascriptSample,
    kinds: ['assertions', 'testCases', 'skipped', 'focused'],
  },
  { id: 'python', file: 'tests/sample.py', source: pythonSample, kinds: ['assertions', 'testCases', 'skipped'] },
  { id: 'go', file: 'tests/sample.go', source: goSample, kinds: ['assertions', 'testCases', 'skipped'] },
  { id: 'ruby', file: 'tests/sample.rb', source: rubySample, kinds: ['assertions', 'testCases', 'skipped', 'focused'] },
  { id: 'java', file: 'tests/sample.java', source: javaSample, kinds: ['assertions'] },
  { id: 'kotlin', file: 'tests/sample.kt', source: kotlinSample, kinds: ['assertions', 'testCases', 'skipped'] },
  { id: 'csharp', file: 'tests/sample.cs', source: csharpSample, kinds: [] },
  { id: 'php', file: 'tests/sample.php', source: phpSample, kinds: ['assertions', 'testCases'] },
];

for (const sample of SAMPLES) {
  assert.equal(languageOf(sample.file, shipped)?.id, sample.id, sample.file);
  assert.equal(oldIsTestFile(sample.file), true, sample.file);
  assert.equal(isTestFile(sample.file), true, sample.file);
  const now = measureTestSuite(sample.source, sample.file);
  assert.deepEqual(now, oldMeasure(sample.source), sample.id);
  for (const kind of sample.kinds) assert.ok(now[kind] > 0, `${sample.id} has no ${kind}`);
}

// One line for each pattern the old single list counted. Every language counts it the same,
// unless MISSING_PATTERNS names the language and the pattern.
const OLD_PATTERN_LINES = [
  { pattern: 'assert(', kind: 'assertions', code: 'assert(1 + 1 === 2);' },
  { pattern: 'assert.equal(', kind: 'assertions', code: 'assert.equal(2, 2);' },
  { pattern: 'expect(', kind: 'assertions', code: 'expect(2).toBe(2);' },
  { pattern: 'self.assertX(', kind: 'assertions', code: 'self.assertReady(x);' },
  { pattern: 't.is(', kind: 'assertions', code: 't.is(1, 1);' },
  { pattern: 'bare assert', kind: 'assertions', code: 'assert 2 == 2' },
  { pattern: 'it(', kind: 'testCases', code: "it('adds', () => {});" },
  { pattern: 'test.each(', kind: 'testCases', code: "test.each([1])('n', () => {});" },
  { pattern: 'def test_', kind: 'testCases', code: 'def test_adds():' },
  { pattern: 'func Test', kind: 'testCases', code: 'func TestAdds(t *testing.T) {}' },
  { pattern: 'it.skip(', kind: 'skipped', code: "it.skip('later', () => {});" },
  { pattern: 'xit(', kind: 'skipped', code: "xit('old', () => {});" },
  { pattern: '@pytest.mark.skip', kind: 'skipped', code: '@pytest.mark.skip(reason="later")' },
  { pattern: 't.Skip(', kind: 'skipped', code: 't.Skip("later")' },
  { pattern: 'it.only(', kind: 'focused', code: "it.only('focus', () => {});" },
  { pattern: 'fit(', kind: 'focused', code: "fit('focus too', () => {});" },
];
// The patterns each language does not have, with why that text is not its code.
const MISSING_PATTERNS = {
  javascript: {
    'bare assert': 'Python assert statement',
    'def test_': 'Python test function',
    'func Test': 'Go test function',
    '@pytest.mark.skip': 'Python skip marker',
    't.Skip(': 'Go skip call',
  },
  python: {
    'func Test': 'Go test function',
    't.Skip(': 'Go skip call',
  },
  go: {
    'bare assert': 'Python assert statement',
    'def test_': 'Python test function',
    '@pytest.mark.skip': 'Python skip marker',
  },
  ruby: {
    'func Test': 'Go test function',
    '@pytest.mark.skip': 'Python skip marker',
    't.Skip(': 'Go skip call',
  },
  java: {
    'def test_': 'Python test function',
    'func Test': 'Go test function',
    '@pytest.mark.skip': 'Python skip marker',
    't.Skip(': 'Go skip call',
  },
  kotlin: {
    'bare assert': 'Python assert statement',
    'def test_': 'Python test function',
    'func Test': 'Go test function',
    '@pytest.mark.skip': 'Python skip marker',
    't.Skip(': 'Go skip call',
  },
  csharp: {
    'bare assert': 'Python assert statement',
    'def test_': 'Python test function',
    'func Test': 'Go test function',
    '@pytest.mark.skip': 'Python skip marker',
    't.Skip(': 'Go skip call',
  },
  php: {
    'self.assertX(': 'PHP uses $this->assert',
    'bare assert': 'Python assert statement',
    'def test_': 'Python test function',
    'func Test': 'Go test function',
    '@pytest.mark.skip': 'Python skip marker',
    't.Skip(': 'Go skip call',
  },
};

for (const sample of SAMPLES) {
  for (const line of OLD_PATTERN_LINES) {
    const was = oldMeasure(line.code)[line.kind];
    const now = measureTestSuite(line.code, sample.file)[line.kind];
    if (MISSING_PATTERNS[sample.id]?.[line.pattern]) {
      assert.equal(now, 0, `${sample.id} counts ${line.pattern}, which the table says it lacks`);
    } else {
      assert.equal(now, was, `${sample.id} does not count ${line.pattern} as the old list did`);
    }
  }
}

// The same file names count as test files as before, for every language's extensions.
const NAME_STEMS = [
  'tests/sample',
  'tests/SAMPLE',
  'src/sample.test',
  'src/sample_spec',
  'test_sample',
  'spec/sample',
  'src/sample',
  'node_modules/tests/sample',
];
const EXTENSIONS = [
  '.js', '.jsx', '.ts', '.tsx', '.mjs', '.cjs', '.mts', '.cts', '.mjsx', '.cjsx', '.mtsx', '.ctsx',
  '.py', '.go', '.rb', '.java', '.kt', '.kts', '.cs', '.csx', '.php', '.dart', '.swift', '.rs',
  '.m', '.mm', '.txt', '.PY', '.Kt',
];
for (const stem of NAME_STEMS) {
  for (const extension of EXTENSIONS) {
    const file = `${stem}${extension}`;
    assert.equal(isTestFile(file), oldIsTestFile(file), file);
  }
}
const NOT_TEST_SAMPLES = [
  'tests/sample.dart', 'tests/sample.swift', 'tests/sample.rs', 'tests/sample.m', 'tests/sample.mm',
];
for (const file of NOT_TEST_SAMPLES) {
  assert.equal(isTestFile(file), false, file);
}
// Accepted difference: a file named only by a language ending is no longer a test file.
assert.equal(oldIsTestFile('tests/.js'), true);
assert.equal(isTestFile('tests/.js'), false);
assert.throws(() => measureTestSuite('it("adds", () => {});', 'docs/notes.md'), /docs\/notes\.md/);

// Every git-tracked file keeps its test status; test files keep their counts, except these.
// A skip marker of another language, quoted in a JavaScript file, no longer counts.
const CHANGED_ON_PURPOSE = new Map([
  ['src/core/test-generator.ts', ['skipped']], // quotes a Go skip call
  ['tests/test-language-format.mjs', ['skipped']], // quotes a pytest skip marker
  ['tests/test-test-compare.mjs', ['skipped']], // quotes a pytest skip marker
]);
// Holds the other languages' samples as text; the samples above check it instead.
const SAMPLE_HOLDER = 'tests/test-language-counts.mjs';

const listed = spawnSync('git', ['ls-files', '-z'], { cwd: root, encoding: 'utf8' });
assert.equal(listed.status, 0, listed.stderr);
const tracked = listed.stdout.split('\0').filter(Boolean);
for (const file of tracked) assert.equal(isTestFile(file), oldIsTestFile(file), file);

const trackedTests = tracked.filter((file) => oldIsTestFile(file));
assert.ok(trackedTests.length > 0, 'git lists no test files');
for (const file of trackedTests) {
  if (file === SAMPLE_HOLDER) continue;
  const source = fs.readFileSync(path.join(root, file), 'utf8');
  const was = oldMeasure(source);
  const now = measureTestSuite(source, file);
  const changed = Object.keys(was).filter((metric) => was[metric] !== now[metric]);
  assert.deepEqual(changed, CHANGED_ON_PURPOSE.get(file) ?? [], file);
  for (const metric of changed) assert.ok(now[metric] < was[metric], `${file}: ${metric} went up`);
}

// A Python test renamed to JavaScript with fewer assertions is still refused.
const renameBefore = [
  'def test_adds():',
  '    total = 1 + 2',
  '    values = [total, total * 2, total * 3]',
  '    first = values[0]',
  '    second = values[1]',
  '    third = values[2]',
  '    sum_all = first + second + third',
  '    product = first * second * third',
  '    assert total == 3',
  '    assert first == 1',
  '    assert sum_all == 6',
  '',
].join('\n');
const renameAfter = [
  "test('adds', () => {",
  '    total = 1 + 2',
  '    values = [total, total * 2, total * 3]',
  '    first = values[0]',
  '    second = values[1]',
  '    third = values[2]',
  '    sum_all = first + second + third',
  '    product = first * second * third',
  '    assert(total == 3);',
  '});',
  '',
].join('\n');
const gitIn = (cwd, ...args) => {
  const res = spawnSync('git', args, { cwd, encoding: 'utf8' });
  assert.equal(res.status, 0, `git ${args.join(' ')}: ${res.stderr}`);
};
const renamed = fs.mkdtempSync(path.join(os.tmpdir(), 'nativ-rename-'));
try {
  gitIn(renamed, 'init', '-q', '-b', 'main');
  gitIn(renamed, 'config', 'user.email', 't@example.com');
  gitIn(renamed, 'config', 'user.name', 'T');
  fs.mkdirSync(path.join(renamed, 'tests'));
  fs.writeFileSync(path.join(renamed, 'tests', 'a_test.py'), renameBefore);
  gitIn(renamed, 'add', '-A');
  gitIn(renamed, 'commit', '-q', '-m', 'base');
  fs.rmSync(path.join(renamed, 'tests', 'a_test.py'));
  fs.writeFileSync(path.join(renamed, 'tests', 'a_test.js'), renameAfter);
  gitIn(renamed, 'add', '-A');
  const report = TestIntegrityGuard.evaluate(renamed, 'task-1');
  assert.equal(report.approved, false, 'a renamed test with fewer assertions is refused');
  assert.deepEqual(report.findings.map((f) => f.rule), ['TEST_ASSERTIONS_REMOVED']);
} finally {
  fs.rmSync(renamed, { recursive: true, force: true });
}

console.log('language-counts ok');
