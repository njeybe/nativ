// Commented-out Ruby and PHP tests count as removed; "=begin" or "#[" in code hides no test.
import assert from 'node:assert/strict';
import { loadShippedLanguages } from '../dist/core/languages/language-loader.js';
import { compareTests } from '../dist/core/verifier/test-compare.js';

const languages = loadShippedLanguages();
const lines = (...rows) => rows.join('\n');
const kinds = (result) => result.weakened.map((w) => w.kind);
const quiet = (result) => {
  assert.deepEqual(result.weakened, []);
  assert.deepEqual(result.expectations, []);
};

function compare(id, before, after) {
  const language = languages.find((l) => l.id === id);
  assert.ok(language, `no shipped language ${id}`);
  return compareTests(before, after, language);
}

// Ruby: a test between =begin and =end is commented out, so its case and assertion are gone.
const RUBY = lines(
  'class MathTest < Minitest::Test',
  '  def test_adds',
  '    assert_equal 2, add(1, 1)',
  '  end',
  'end',
);
{
  const after = lines(
    'class MathTest < Minitest::Test',
    '=begin',
    '  def test_adds',
    '    assert_equal 2, add(1, 1)',
    '  end',
    '=end',
    'end',
  );
  assert.deepEqual(kinds(compare('ruby', RUBY, after)), ['cases_removed', 'assertions_removed']);
}

// Ruby: "=begin" after other code is not a comment, so the test below it still counts.
{
  const after = lines(
    'class MathTest < Minitest::Test',
    '  flag =begin',
    '  def test_adds',
    '    assert_equal 2, add(1, 1)',
    '  end',
    'end',
  );
  quiet(compare('ruby', RUBY, after));
}

// Ruby: an "=end" mid-line does not close the comment, so the assertion below it is gone too.
{
  const after = lines(
    'class MathTest < Minitest::Test',
    '=begin',
    '  def test_adds',
    '    x = 1 =end',
    '    assert_equal 2, add(1, 1)',
    '  end',
    '=end',
    'end',
  );
  assert.deepEqual(kinds(compare('ruby', RUBY, after)), ['cases_removed', 'assertions_removed']);
}

// PHP: a test commented out with "#" is gone from the code, so its case and assertion are removed.
const PHP = lines(
  '<?php',
  "test('adds', function () {",
  '    expect(add(1, 1))->toBe(2);',
  '});',
);
{
  const after = lines(
    '<?php',
    "# test('adds', function () {",
    '#     expect(add(1, 1))->toBe(2);',
    '# });',
  );
  assert.deepEqual(kinds(compare('php', PHP, after)), ['cases_removed', 'assertions_removed']);
}

// PHP: #[Test] is an attribute, so it is code and marks a test case; removing it is a weakening.
{
  const before = lines(
    '<?php',
    '#[Test]',
    'public function addsNumbers(): void {',
    '    $this->assertSame(2, add(1, 1));',
    '}',
  );
  const after = lines(
    '<?php',
    'public function addsNumbers(): void {',
    '    $this->assertSame(2, add(1, 1));',
    '}',
  );
  assert.deepEqual(kinds(compare('php', before, after)), ['cases_removed']);
}

console.log('language-comments ok');
