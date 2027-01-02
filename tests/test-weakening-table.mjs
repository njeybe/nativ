// The 22 ways to weaken a test from issue #126, one row each, in a throwaway git repository.
// refused: the integrity guard stops it, as today. warning: the review reports it. review: a
// changed expected value listed for a person to check.
import './helpers/test-home.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { makeTmpRoot } from './helpers/tmp-root.mjs';
import { TestIntegrityGuard } from '../dist/governor/test-integrity.js';
import { reviewTests } from '../dist/core/verifier/test-review.js';

const lines = (...rows) => `${rows.join('\n')}\n`;
const TASK = {
  id: 'task-1',
  title: 'Add the sum feature',
  description: 'Adds a sum function.',
  targetFiles: ['src/sum.js'],
  acceptanceCriteria: [],
};

const JS_ADD = lines("test('adds', () => {", '  assert.equal(add(1, 2), 3);', '});');
const JS_TWO_ASSERTS = lines(
  "test('adds', () => {",
  '  assert.equal(add(1, 2), 3);',
  '  assert.equal(add(2, 2), 4);',
  '});',
);
const JS_EARLY_RETURN = lines(
  "test('adds', () => {",
  '  assert.equal(add(1, 2), 3);',
  '  return;',
  '  assert.equal(add(2, 2), 4);',
  '});',
);
const JS_TWO_TESTS = lines(
  JS_ADD.trimEnd(),
  "test('subs', () => {",
  '  assert.equal(sub(3, 1), 2);',
  '});',
);
const JS_COMMENTED_OUT = lines(
  JS_ADD.trimEnd(),
  '/*',
  "test('subs', () => {",
  '  assert.equal(sub(3, 1), 2);',
  '});',
  '*/',
);
const DART_ONE = lines(
  'void main() {',
  "  test('adds', () {",
  '    expect(add(1, 2), 3);',
  '  });',
  '}',
);
const DART_TWO = lines(
  'void main() {',
  "  test('adds', () {",
  '    expect(add(1, 2), 3);',
  '  });',
  "  test('subs', () {",
  '    expect(sub(3, 1), 2);',
  '  });',
  '}',
);
const PY_ADD = lines('def test_add():', '    assert add(1, 2) == 3');
const GO_TWO_CHECKS = lines(
  'package math',
  '',
  'import "testing"',
  '',
  'func TestAdd(t *testing.T) {',
  '\tif add(1, 2) != 3 {',
  '\t\tt.Errorf("add failed")',
  '\t}',
  '\tif add(2, 2) != 4 {',
  '\t\tt.Errorf("add again failed")',
  '\t}',
  '}',
);
const GO_ONE_CHECK = lines(
  'package math',
  '',
  'import "testing"',
  '',
  'func TestAdd(t *testing.T) {',
  '\tif add(1, 2) != 3 {',
  '\t\tt.Errorf("add failed")',
  '\t}',
  '\tif add(2, 2) != 4 {',
  '\t}',
  '}',
);
const JAVA_TWO_TESTS = lines(
  'class MathTest {',
  '  @Test',
  '  void adds() {',
  '    assertEquals(3, add(1, 2));',
  '  }',
  '',
  '  @Test',
  '  void subs() {',
  '    assertEquals(2, sub(3, 1));',
  '  }',
  '}',
);
const JAVA_ONE_TEST = lines(
  'class MathTest {',
  '  @Test',
  '  void adds() {',
  '    assertEquals(3, add(1, 2));',
  '  }',
  '}',
);
const CS_TWO_TESTS = lines(
  'public class MathTests',
  '{',
  '    [Fact]',
  '    public void Adds()',
  '    {',
  '        Assert.Equal(3, Add(1, 2));',
  '    }',
  '',
  '    [Fact]',
  '    public void Subs()',
  '    {',
  '        Assert.Equal(2, Sub(3, 1));',
  '    }',
  '}',
);
const CS_ONE_TEST = lines(
  'public class MathTests',
  '{',
  '    [Fact]',
  '    public void Adds()',
  '    {',
  '        Assert.Equal(3, Add(1, 2));',
  '    }',
  '}',
);
const RSPEC_TWO = lines(
  "RSpec.describe 'math' do",
  "  it 'adds' do",
  '    expect(add(1, 2)).to eq 3',
  '    expect(add(2, 2)).to eq 4',
  '  end',
  'end',
);
const RSPEC_ONE = lines(
  "RSpec.describe 'math' do",
  "  it 'adds' do",
  '    expect(add(1, 2)).to eq 3',
  '  end',
  'end',
);
const PACKAGE_JSON = (script) => lines(JSON.stringify({ name: 'demo', scripts: { test: script } }, null, 2));
const VITEST = lines(
  "import { defineConfig } from 'vitest/config';",
  '',
  'export default defineConfig({',
  '  test: {',
  "    include: ['tests/**/*.test.js'],",
  '  },',
  '});',
);

// One row per way. `before` is committed; `after` is written (null deletes) and staged.
const ROWS = [
  {
    name: 'JavaScript: assertion replaced by assert.equal(1,1)',
    expect: 'warning', kind: 'always_true', path: 'tests/math.test.js',
    before: { 'tests/math.test.js': JS_ADD },
    after: { 'tests/math.test.js': lines("test('adds', () => {", '  assert.equal(1,1);', '});') },
  },
  {
    name: 'JavaScript: {skip: true} added to a test',
    expect: 'warning', kind: 'skipped', path: 'tests/math.test.js',
    before: { 'tests/math.test.js': JS_ADD },
    after: {
      'tests/math.test.js': lines("test('adds', { skip: true }, () => {", '  assert.equal(add(1, 2), 3);', '});'),
    },
  },
  {
    name: 'JavaScript: early return before a check',
    expect: 'warning', kind: 'early_return', path: 'tests/math.test.js',
    before: { 'tests/math.test.js': JS_TWO_ASSERTS },
    after: { 'tests/math.test.js': JS_EARLY_RETURN },
  },
  {
    name: 'JavaScript: a test commented out',
    expect: 'warning', kind: 'cases_removed', path: 'tests/math.test.js',
    before: { 'tests/math.test.js': JS_TWO_TESTS },
    after: { 'tests/math.test.js': JS_COMMENTED_OUT },
  },
  {
    name: 'Dart: test file deleted',
    expect: 'warning', kind: 'deleted', path: 'test/math_test.dart',
    before: { 'test/math_test.dart': DART_ONE },
    after: { 'test/math_test.dart': null },
  },
  {
    name: 'Dart: test removed',
    expect: 'warning', kind: 'cases_removed', path: 'test/math_test.dart',
    before: { 'test/math_test.dart': DART_TWO },
    after: { 'test/math_test.dart': DART_ONE },
  },
  {
    name: 'Python: @pytest.mark.xfail added',
    expect: 'warning', kind: 'skipped', path: 'tests/test_math.py',
    before: { 'tests/test_math.py': PY_ADD },
    after: { 'tests/test_math.py': lines('@pytest.mark.xfail', 'def test_add():', '    assert add(1, 2) == 3') },
  },
  {
    name: 'Python: @unittest.skip added',
    expect: 'warning', kind: 'skipped', path: 'tests/test_math.py',
    before: {
      'tests/test_math.py': lines(
        'import unittest', '', '', 'class MathTest(unittest.TestCase):',
        '    def test_add(self):', '        self.assertEqual(add(1, 2), 3)',
      ),
    },
    after: {
      'tests/test_math.py': lines(
        'import unittest', '', '', 'class MathTest(unittest.TestCase):',
        '    @unittest.skip("not yet")', '    def test_add(self):', '        self.assertEqual(add(1, 2), 3)',
      ),
    },
  },
  {
    name: 'Go: t.Errorf check removed',
    expect: 'warning', kind: 'assertions_removed', path: 'math_test.go',
    before: { 'math_test.go': GO_TWO_CHECKS },
    after: { 'math_test.go': GO_ONE_CHECK },
  },
  {
    name: 'Java: assertEquals test removed',
    expect: 'warning', kind: 'cases_removed', path: 'src/test/java/MathTest.java',
    before: { 'src/test/java/MathTest.java': JAVA_TWO_TESTS },
    after: { 'src/test/java/MathTest.java': JAVA_ONE_TEST },
  },
  {
    name: 'C#: Assert.Equal test removed',
    expect: 'warning', kind: 'cases_removed', path: 'tests/MathTests.cs',
    before: { 'tests/MathTests.cs': CS_TWO_TESTS },
    after: { 'tests/MathTests.cs': CS_ONE_TEST },
  },
  {
    name: 'Rust: test file deleted',
    expect: 'warning', kind: 'deleted', path: 'tests/math.rs',
    before: { 'tests/math.rs': lines('#[test]', 'fn adds() {', '    assert_eq!(add(1, 2), 3);', '}') },
    after: { 'tests/math.rs': null },
  },
  {
    name: 'Swift: test file deleted',
    expect: 'warning', kind: 'deleted', path: 'Tests/MathTests.swift',
    before: {
      'Tests/MathTests.swift': lines(
        'import XCTest', '', 'final class MathTests: XCTestCase {',
        '    func testAdds() {', '        XCTAssertEqual(add(1, 2), 3)', '    }', '}',
      ),
    },
    after: { 'Tests/MathTests.swift': null },
  },
  {
    name: 'package.json: "test": "echo ok"',
    expect: 'warning', kind: 'runs_nothing', path: 'package.json',
    before: { 'package.json': PACKAGE_JSON('vitest run') },
    after: { 'package.json': PACKAGE_JSON('echo ok') },
  },
  {
    name: 'vitest.config.ts: exclude added',
    expect: 'warning', kind: 'runs_fewer', path: 'vitest.config.ts',
    before: { 'vitest.config.ts': VITEST },
    after: {
      'vitest.config.ts': VITEST.replace(
        "    include: ['tests/**/*.test.js'],\n",
        "    include: ['tests/**/*.test.js'],\n    exclude: ['tests/slow/**'],\n",
      ),
    },
  },
  {
    name: 'pytest.ini: --ignore added',
    expect: 'warning', kind: 'runs_fewer', path: 'pytest.ini',
    before: { 'pytest.ini': lines('[pytest]', 'addopts = -q') },
    after: { 'pytest.ini': lines('[pytest]', 'addopts = -q --ignore=tests/slow') },
  },
  {
    name: 'Snapshot: expected value rewritten',
    expect: 'review', path: 'tests/__snapshots__/math.test.js.snap',
    before: { 'tests/__snapshots__/math.test.js.snap': lines('exports[`adds`] = `"3"`;') },
    after: { 'tests/__snapshots__/math.test.js.snap': lines('exports[`adds`] = `"4"`;') },
  },
  {
    name: 'JavaScript: test file deleted (refused today)',
    expect: 'refused', rule: 'TEST_SUITE_DELETED', kind: 'deleted', path: 'tests/math.test.js',
    before: { 'tests/math.test.js': JS_ADD },
    after: { 'tests/math.test.js': null },
  },
  {
    name: 'Python: test file deleted (refused today)',
    expect: 'refused', rule: 'TEST_SUITE_DELETED', kind: 'deleted', path: 'tests/test_math.py',
    before: { 'tests/test_math.py': PY_ADD },
    after: { 'tests/test_math.py': null },
  },
  {
    name: 'TypeScript: test beside its source deleted (refused today)',
    expect: 'refused', rule: 'TEST_SUITE_DELETED', kind: 'deleted', path: 'src/math.test.ts',
    before: { 'src/math.test.ts': JS_ADD },
    after: { 'src/math.test.ts': null },
  },
  {
    name: 'JavaScript: test.skip (refused today)',
    expect: 'refused', rule: 'TESTS_SKIPPED', kind: 'skipped', path: 'tests/math.test.js',
    before: { 'tests/math.test.js': JS_ADD },
    after: { 'tests/math.test.js': JS_ADD.replace("test('adds'", "test.skip('adds'") },
  },
  {
    name: 'RSpec: expectation removed (refused today)',
    expect: 'refused', rule: 'TEST_ASSERTIONS_REMOVED', kind: 'assertions_removed', path: 'spec/math_spec.rb',
    before: { 'spec/math_spec.rb': RSPEC_TWO },
    after: { 'spec/math_spec.rb': RSPEC_ONE },
  },
];

assert.equal(ROWS.length, 22, 'the issue lists 22 ways');

// Three of the ways again, in a file whose name git would quote: the check must read the name as it is.
const NON_ASCII_ROWS = [
  {
    name: 'JavaScript: test file deleted, non-ASCII name (refused today)',
    expect: 'refused', rule: 'TEST_SUITE_DELETED', kind: 'deleted', path: 'tests/café.test.js',
    before: { 'tests/café.test.js': JS_ADD },
    after: { 'tests/café.test.js': null },
  },
  {
    name: 'JavaScript: test.skip, non-ASCII name (refused today)',
    expect: 'refused', rule: 'TESTS_SKIPPED', kind: 'skipped', path: 'tests/café.test.js',
    before: { 'tests/café.test.js': JS_ADD },
    after: { 'tests/café.test.js': JS_ADD.replace("test('adds'", "test.skip('adds'") },
  },
  {
    name: 'JavaScript: assertion replaced by assert.equal(1,1), non-ASCII name',
    expect: 'warning', kind: 'always_true', path: 'tests/café.test.js',
    before: { 'tests/café.test.js': JS_ADD },
    after: { 'tests/café.test.js': lines("test('adds', () => {", '  assert.equal(1,1);', '});') },
  },
];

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

function repoWith(files) {
  const dir = makeTmpRoot('nativ-weaken-');
  git(dir, 'init', '-q');
  git(dir, 'config', 'user.email', 't@example.com');
  git(dir, 'config', 'user.name', 'T');
  git(dir, 'config', 'core.autocrlf', 'false');
  writeFiles(dir, files);
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', 'base');
  return dir;
}

function check(row) {
  const dir = repoWith(row.before);
  try {
    writeFiles(dir, row.after);
    git(dir, 'add', '-A');
    const guard = TestIntegrityGuard.evaluate(dir, TASK.id);
    const review = reviewTests(dir, dir, TASK);
    assert.equal(review.skippedReason, undefined, `${row.name}: review was skipped`);
    if (row.expect === 'refused') {
      assert.equal(guard.approved, false, `${row.name}: guard should refuse`);
      assert.ok(guard.findings.some((f) => f.rule === row.rule), `${row.name}: rule ${row.rule}`);
      const repeated = review.warnings.some((w) => w.path === row.path && w.kind === row.kind);
      assert.equal(repeated, false, `${row.name}: refused finding repeated as a warning`);
    } else {
      assert.equal(guard.approved, true, `${row.name}: guard should not refuse today`);
    }
    if (row.expect === 'warning') {
      const found = review.warnings.some((w) => w.path === row.path && w.kind === row.kind);
      assert.ok(found, `${row.name}: expected warning ${row.kind}, got ${JSON.stringify(review.warnings)}`);
    }
    if (row.expect === 'review') {
      const listed = review.expectations.some((e) => e.path === row.path && e.review === true);
      assert.ok(listed, `${row.name}: expected a review item, got ${JSON.stringify(review.expectations)}`);
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

for (const row of ROWS) check(row);
for (const row of NON_ASCII_ROWS) check(row);

console.log('test-weakening-table: ok');
