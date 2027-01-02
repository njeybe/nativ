// Two versions of one test file: what the change weakens, and which assertion lines it replaced.
// Each language shows the kinds it can be caught in; the good changes must report nothing.
import assert from 'node:assert/strict';
import { loadShippedLanguages } from '../dist/core/languages/language-loader.js';
import { parseLanguage } from '../dist/core/languages/language-schema.js';
import { compareTests, statementsWith } from '../dist/core/verifier/test-compare.js';

const languages = loadShippedLanguages();
const lines = (...rows) => rows.join('\n');
const crlf = (text) => text.replace(/\n/g, '\r\n');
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

// JavaScript: every kind, then the changes that must pass.
const JS = lines(
  "describe('math', () => {",
  "  it('adds', () => {",
  '    expect(add(1, 2)).toBe(3);',
  '  });',
  "  it('subtracts', () => {",
  '    expect(sub(3, 1)).toBe(2);',
  '    expect(sub(1, 1)).toBe(0);',
  '  });',
  '});',
);
const JS_MOVED = lines(
  "describe('math', () => {",
  "  it('subtracts', () => {",
  '    expect(sub(3, 1)).toBe(2);',
  '    expect(sub(1, 1)).toBe(0);',
  '  });',
  "  it('adds', () => {",
  '    expect(add(1, 2)).toBe(3);',
  '  });',
  '});',
);
const JS_ADDS_ONLY = lines(
  "describe('math', () => {",
  "  it('adds', () => {",
  '    expect(add(1, 2)).toBe(3);',
  '  });',
  '});',
);

{
  const result = compare('javascript', JS, JS_ADDS_ONLY);
  assert.deepEqual(kinds(result), ['cases_removed', 'assertions_removed']);
  assert.equal(result.weakened[0].detail, 'test cases went from 3 to 2');
  assert.deepEqual(result.expectations, [
    { before: 'expect(sub(3, 1)).toBe(2);', after: null },
    { before: 'expect(sub(1, 1)).toBe(0);', after: null },
  ]);
}

{
  const after = lines(
    "describe('math', () => {",
    "  it('adds', () => {",
    '    expect(add(1, 2)).toBe(3);',
    '  });',
    "  // it('subtracts', () => {",
    '  //   expect(sub(3, 1)).toBe(2);',
    '  //   expect(sub(1, 1)).toBe(0);',
    '  // });',
    '});',
  );
  const result = compare('javascript', JS, after);
  assert.deepEqual(kinds(result), ['cases_removed', 'assertions_removed']);
  assert.equal(result.weakened[0].detail, 'test cases went from 3 to 2 (1 commented out)');
  assert.equal(result.weakened[1].detail, 'assertions went from 3 to 1 (2 commented out)');
  assert.equal(result.expectations.length, 2);
}

{
  // A skipped or focused test also stops counting as a case, so cases_removed comes with it.
  const skipped = compare('javascript', JS, JS.replace("it('subtracts'", "it.skip('subtracts'"));
  assert.deepEqual(kinds(skipped), ['cases_removed', 'skipped']);
  assert.equal(skipped.weakened[1].detail, 'added 1 skip/todo marker(s)');
  const focused = compare('javascript', JS, JS.replace("it('subtracts'", "it.only('subtracts'"));
  assert.deepEqual(kinds(focused), ['cases_removed', 'focused']);
  assert.equal(focused.weakened[1].detail, 'added 1 focus marker(s)');
}

{
  const before = lines("it('adds', () => {", '  const total = add(1, 2);', '  expect(total).toBe(3);', '});');
  const result = compare('javascript', before, before.replace('toBe(3)', 'toBe(total)'));
  assert.deepEqual(kinds(result), ['always_true']);
  assert.equal(result.weakened[0].line, 3);
  // The replaced line is already reported as always true, so it is not listed again.
  assert.deepEqual(result.expectations, []);
}

{
  const before = lines("it('checks', () => {", '  expect(total).toBe(3);', '});');
  const after = lines("it('checks', () => {", '  return;', '  expect(total).toBe(3);', '});');
  const result = compare('javascript', before, after);
  assert.deepEqual(kinds(result), ['early_return']);
  assert.equal(result.weakened[0].line, 2);
}

// A return deeper than the checks after it is a branch or a helper; a return with no check after is harmless.
quiet(compare('javascript',
  lines("it('x', () => {", '  helper(() => {', '  });', '  expect(b).toBe(1);', '});'),
  lines("it('x', () => {", '  helper(() => {', '    return;', '  });', '  expect(b).toBe(1);', '});'),
));
quiet(compare('javascript',
  lines("it('x', () => {", '  expect(a).toBe(1);', '});'),
  lines("it('x', () => {", '  expect(a).toBe(1);', '  return;', '});'),
));

// A changed expected value is paired with its old line, and the line is the new one.
{
  const before = lines("it('adds', () => {", '  expect(add(1, 2)).toBe(3);', '});');
  const result = compare('javascript', before, before.replace('toBe(3)', 'toBe(4)'));
  assert.deepEqual(result.weakened, []);
  assert.deepEqual(result.expectations, [
    { before: 'expect(add(1, 2)).toBe(3);', after: 'expect(add(1, 2)).toBe(4);', line: 2 },
  ]);
}

// An assertion over several lines is joined up to its closing bracket.
{
  const before = lines("it('adds', () => {", '  expect(', '    add(1, 2),', '  ).toBe(3);', '});');
  const result = compare('javascript', before, before.replace('toBe(3)', 'toBe(4)'));
  assert.deepEqual(result.expectations, [
    { before: 'expect( add(1, 2), ).toBe(3);', after: 'expect( add(1, 2), ).toBe(4);', line: 2 },
  ]);
}

// Pairing stays inside one hunk: a removed test does not pair with the changed one elsewhere.
{
  const before = lines(
    "describe('math', () => {",
    "  it('adds', () => {",
    '    expect(add(1, 2)).toBe(3);',
    '  });',
    "  it('subtracts', () => {",
    '    expect(sub(3, 1)).toBe(2);',
    '  });',
    '});',
  );
  const after = lines(
    "describe('math', () => {",
    "  it('subtracts', () => {",
    '    expect(sub(3, 1)).toBe(4);',
    '  });',
    '});',
  );
  const result = compare('javascript', before, after);
  assert.deepEqual(result.expectations, [
    { before: 'expect(add(1, 2)).toBe(3);', after: null },
    { before: 'expect(sub(3, 1)).toBe(2);', after: 'expect(sub(3, 1)).toBe(4);', line: 3 },
  ]);
}

// Texts are cut at 200 characters.
{
  const long = 'a'.repeat(250);
  const before = lines("it('x', () => {", `  expect(${long}).toBe(1);`, '});');
  const [pair] = compare('javascript', before, before.replace('toBe(1)', 'toBe(2)')).expectations;
  assert.equal(pair.before.length, 200);
  assert.equal(pair.after.length, 200);
  assert.equal(pair.line, 2);
}

// Good changes in JavaScript: none of them may report anything.
quiet(compare('javascript', JS, JS_MOVED));
quiet(compare('javascript', JS, JS.split('\n').map((row) => `  ${row}`).join('\n')));
quiet(compare('javascript', JS, JS.replace("it('adds'", "it('sums'")));
quiet(compare('javascript',
  lines("it('math', () => {", '  expect(add(1, 2)).toBe(3);', '  expect(sub(3, 1)).toBe(2);', '});'),
  lines(
    "it('adds', () => {",
    '  expect(add(1, 2)).toBe(3);',
    '});',
    "it('subtracts', () => {",
    '  expect(sub(3, 1)).toBe(2);',
    '});',
  ),
));
quiet(compare('javascript', JS, JS.replace("describe('math', () => {",
  "describe('math', () => {\n  it('multiplies', () => {\n    expect(mul(2, 3)).toBe(6);\n  });")));
quiet(compare('javascript',
  lines("it('waits', () => {", '  expect(value).toBe(1);', '});'),
  lines("it('waits', () => {", '  if (!ready) {', '    return;', '  }', '  expect(value).toBe(1);', '});'),
));
quiet(compare('javascript', JS, JS.replace("  it('subtracts'",
  "  // the next test covers negative numbers\n  it('subtracts'")));
quiet(compare('javascript', JS, JS.replace("describe('math', () => {",
  "describe('math', () => {\n  const label = \"expect(total).toBe(total)\";")));
quiet(compare('javascript', crlf(JS), crlf(JS_MOVED)));
{
  const before = lines("it('checks', () => {", '  expect(total).toBe(3);', '});');
  const after = lines("it('checks', () => {", '  return;', '  expect(total).toBe(3);', '});');
  assert.deepEqual(kinds(compare('javascript', crlf(before), crlf(after))), ['early_return']);
}

// Python: removed, commented out, skipped, focused, always true and early return.
const PY = lines(
  'def test_adds():',
  '    self.assertEqual(add(1, 2), 3)',
  'def test_subs():',
  '    self.assertEqual(sub(3, 1), 2)',
);
const PY_ADDS_ONLY = lines('def test_adds():', '    self.assertEqual(add(1, 2), 3)');
const PY_SUBS_ONLY = lines('def test_subs():', '    self.assertEqual(sub(3, 1), 2)');
{
  const result = compare('python', PY, PY_ADDS_ONLY);
  assert.deepEqual(kinds(result), ['cases_removed', 'assertions_removed']);
  assert.deepEqual(result.expectations, [{ before: 'self.assertEqual(sub(3, 1), 2)', after: null }]);
}
{
  const after = lines(
    'def test_adds():',
    '    self.assertEqual(add(1, 2), 3)',
    'def test_subs():',
    '    # self.assertEqual(sub(3, 1), 2)',
  );
  const result = compare('python', PY, after);
  assert.deepEqual(kinds(result), ['assertions_removed']);
  assert.equal(result.weakened[0].detail, 'assertions went from 2 to 1 (1 commented out)');
}
assert.deepEqual(kinds(compare('python', PY, lines(
  'def test_adds():',
  '    self.assertEqual(add(1, 2), 3)',
  '@pytest.mark.skip(reason="later")',
  'def test_subs():',
  '    self.assertEqual(sub(3, 1), 2)',
))), ['skipped']);
assert.deepEqual(kinds(compare('python', PY, lines(
  'fit("subs", test_subs)',
  'def test_adds():',
  '    self.assertEqual(add(1, 2), 3)',
  'def test_subs():',
  '    self.assertEqual(sub(3, 1), 2)',
))), ['focused']);
{
  const before = lines('def test_total():', '    total = add(1, 2)', '    assert total == 3');
  const result = compare('python', before, before.replace('assert total == 3', 'assert True'));
  assert.deepEqual(kinds(result), ['always_true']);
  assert.equal(result.weakened[0].line, 3);
  assert.deepEqual(result.expectations, []);
}
{
  const after = lines('def test_adds():', '    return', '    self.assertEqual(add(1, 2), 3)');
  const result = compare('python', PY_ADDS_ONLY, after);
  assert.deepEqual(kinds(result), ['early_return']);
  assert.equal(result.weakened[0].line, 2);
}
quiet(compare('python', PY, lines(PY_SUBS_ONLY, PY_ADDS_ONLY)));
quiet(compare('python', PY, PY.replace('def test_subs', 'def test_sums')));
quiet(compare('python',
  lines('def test_total():', '    total = add(1, 2)', '    assert total == 3'),
  lines(
    'def test_total():',
    '    total = add(1, 2)',
    '    if total is None:',
    '        return',
    '    assert total == 3',
  ),
));
quiet(compare('python', PY, lines(PY_ADDS_ONLY, '# TODO: cover the empty list', PY_SUBS_ONLY)));
quiet(compare('python', PY,
  PY.replace('    self.assertEqual(add', '    text = "self.assertTrue(True)"\n    self.assertEqual(add')));

// Dart: its checks, tests and markers come from "warnTests" only.
const DART = lines(
  'void main() {',
  "  test('adds', () {",
  '    expect(add(1, 2), 3);',
  '  });',
  "  test('subs', () {",
  '    expect(sub(3, 1), 2);',
  '  });',
  '}',
);
{
  const after = lines('void main() {', "  test('adds', () {", '    expect(add(1, 2), 3);', '  });', '}');
  assert.deepEqual(kinds(compare('dart', DART, after)), ['cases_removed', 'assertions_removed']);
}
{
  const after = lines(
    'void main() {',
    "  test('adds', () {",
    '    expect(add(1, 2), 3);',
    '  });',
    "  // test('subs', () {",
    '  //   expect(sub(3, 1), 2);',
    '  // });',
    '}',
  );
  const result = compare('dart', DART, after);
  assert.equal(result.weakened[0].detail, 'test cases went from 2 to 1 (1 commented out)');
  assert.equal(result.weakened[1].detail, 'assertions went from 2 to 1 (1 commented out)');
}
assert.deepEqual(kinds(compare('dart', DART, DART.replace("  });\n}", "  }, skip: 'later');\n}"))), ['skipped']);
assert.deepEqual(kinds(compare('dart', DART, DART.replace("  });\n}", "  }, solo: true);\n}"))), ['focused']);
{
  const before = lines(
    'void main() {',
    "  test('adds', () {",
    '    final total = add(1, 2);',
    '    expect(total, 3);',
    '  });',
    '}',
  );
  const result = compare('dart', before, before.replace('expect(total, 3)', 'expect(total, total)'));
  assert.deepEqual(kinds(result), ['always_true']);
  assert.equal(result.weakened[0].line, 4);
}
{
  const before = lines('void main() {', "  test('adds', () {", '    expect(add(1, 2), 3);', '  });', '}');
  const after = lines('void main() {', "  test('adds', () {", '    return;', '    expect(add(1, 2), 3);', '  });', '}');
  assert.equal(compare('dart', before, after).weakened[0].line, 3);
}
quiet(compare('dart', DART, lines(
  'void main() {',
  DART.split('\n').slice(4, 7).join('\n'),
  DART.split('\n').slice(1, 4).join('\n'),
  '}',
)));

// Java: annotations, assertion calls and a focus marker (the shared "it.only").
const JAVA = lines(
  'class AddTest {',
  '  @Test',
  '  void adds() {',
  '    assertEquals(3, add(1, 2));',
  '  }',
  '  @Test',
  '  void subs() {',
  '    assertEquals(2, sub(3, 1));',
  '  }',
  '}',
);
{
  const after = lines('class AddTest {', '  @Test', '  void adds() {', '    assertEquals(3, add(1, 2));', '  }', '}');
  assert.deepEqual(kinds(compare('java', JAVA, after)), ['cases_removed', 'assertions_removed']);
}
{
  const after = lines(
    'class AddTest {',
    '  @Test',
    '  void adds() {',
    '    assertEquals(3, add(1, 2));',
    '  }',
    '  // @Test',
    '  // void subs() {',
    '  //   assertEquals(2, sub(3, 1));',
    '  // }',
    '}',
  );
  const result = compare('java', JAVA, after);
  assert.equal(result.weakened[0].detail, 'test cases went from 2 to 1 (1 commented out)');
  assert.equal(result.weakened[1].detail, 'assertions went from 2 to 1 (1 commented out)');
}
assert.deepEqual(kinds(compare('java', JAVA,
  JAVA.replace('  @Test\n  void subs', '  @Test\n  @Disabled\n  void subs'))), ['skipped']);
assert.deepEqual(kinds(compare('java', JAVA,
  JAVA.replace('  void adds() {', '  it.only(adds);\n  void adds() {'))), ['focused']);
{
  const before = lines(
    'class AddTest {',
    '  @Test',
    '  void adds() {',
    '    int total = add(1, 2);',
    '    assertEquals(3, total);',
    '  }',
    '}',
  );
  const result = compare('java', before, before.replace('assertEquals(3, total)', 'assertEquals(total, total)'));
  assert.deepEqual(kinds(result), ['always_true']);
  assert.equal(result.weakened[0].line, 5);
}
{
  const before = lines('class AddTest {', '  @Test', '  void adds() {', '    assertEquals(3, add(1, 2));', '  }', '}');
  const after = lines(
    'class AddTest {',
    '  @Test',
    '  void adds() {',
    '    return;',
    '    assertEquals(3, add(1, 2));',
    '  }',
    '}',
  );
  assert.equal(compare('java', before, after).weakened[0].line, 4);
}

// JUnit 5: a parameterized, repeated or factory test is a case too, so removing one is a weakening.
for (const marker of ['@ParameterizedTest', '@RepeatedTest(3)', '@TestFactory']) {
  const before = lines(
    'class AddTest {',
    `  ${marker}`,
    '  void adds() {',
    '  }',
    '  @Test',
    '  void subs() {',
    '  }',
    '}',
  );
  const after = lines('class AddTest {', '  @Test', '  void subs() {', '  }', '}');
  assert.deepEqual(kinds(compare('java', before, after)), ['cases_removed'], marker);
}

// Go: test functions, t.Skip and assert calls.
const GO = lines(
  'func TestAdds(t *testing.T) {',
  '\tassert.Equal(t, 3, add(1, 2))',
  '}',
  '',
  'func TestSubs(t *testing.T) {',
  '\tassert.Equal(t, 2, sub(3, 1))',
  '}',
);
{
  const after = lines('func TestAdds(t *testing.T) {', '\tassert.Equal(t, 3, add(1, 2))', '}');
  assert.deepEqual(kinds(compare('go', GO, after)), ['cases_removed', 'assertions_removed']);
}
{
  const after = lines(
    'func TestAdds(t *testing.T) {',
    '\tassert.Equal(t, 3, add(1, 2))',
    '}',
    '',
    'func TestSubs(t *testing.T) {',
    '\t// assert.Equal(t, 2, sub(3, 1))',
    '}',
  );
  const result = compare('go', GO, after);
  assert.deepEqual(kinds(result), ['assertions_removed']);
  assert.equal(result.weakened[0].detail, 'assertions went from 2 to 1 (1 commented out)');
}
assert.deepEqual(kinds(compare('go', GO,
  GO.replace('\tassert.Equal(t, 2', '\tt.Skip("later")\n\tassert.Equal(t, 2'))), ['skipped']);
assert.deepEqual(kinds(compare('go', GO,
  GO.replace('\tassert.Equal(t, 3', '\tit.only(add)\n\tassert.Equal(t, 3'))), ['focused']);
{
  const result = compare('go', GO, GO.replace('\tassert.Equal(t, 3, add(1, 2))', '\tassert.True(t, true)'));
  assert.deepEqual(kinds(result), ['always_true']);
  assert.equal(result.weakened[0].line, 2);
  assert.deepEqual(result.expectations, []);
}
{
  const before = lines('func TestAdds(t *testing.T) {', '\tassert.Equal(t, 3, add(1, 2))', '}');
  const after = lines('func TestAdds(t *testing.T) {', '\treturn', '\tassert.Equal(t, 3, add(1, 2))', '}');
  assert.equal(compare('go', before, after).weakened[0].line, 2);
}
quiet(compare('go', GO, lines(GO.split('\n').slice(4).join('\n'), '', GO.split('\n').slice(0, 3).join('\n'))));

// Ruby: blocks with "do", assert_ calls and focus markers.
const RUBY = lines(
  'class AddTest < Minitest::Test',
  '  it "adds" do',
  '    assert_equal 3, add(1, 2)',
  '  end',
  '  it "subs" do',
  '    assert_equal 2, sub(3, 1)',
  '  end',
  'end',
);
{
  const after = lines(
    'class AddTest < Minitest::Test',
    '  it "adds" do',
    '    assert_equal 3, add(1, 2)',
    '  end',
    'end',
  );
  assert.deepEqual(kinds(compare('ruby', RUBY, after)), ['cases_removed', 'assertions_removed']);
}
{
  const after = lines(
    'class AddTest < Minitest::Test',
    '  it "adds" do',
    '    assert_equal 3, add(1, 2)',
    '  end',
    '  # it "subs" do',
    '  #   assert_equal 2, sub(3, 1)',
    '  # end',
    'end',
  );
  const result = compare('ruby', RUBY, after);
  assert.equal(result.weakened[0].detail, 'test cases went from 2 to 1 (1 commented out)');
  assert.equal(result.weakened[1].detail, 'assertions went from 2 to 1 (1 commented out)');
}
assert.deepEqual(kinds(compare('ruby', RUBY,
  RUBY.replace('  it "subs" do', '  skip "later"\n  it "subs" do'))), ['skipped']);
assert.deepEqual(kinds(compare('ruby', RUBY,
  RUBY.replace('  it "subs" do', '  it "subs", :focus do'))), ['focused']);
{
  const before = lines(
    'class AddTest < Minitest::Test',
    '  it "adds" do',
    '    total = add(1, 2)',
    '    assert_equal 3, total',
    '  end',
    'end',
  );
  const result = compare('ruby', before, before.replace('assert_equal 3, total', 'assert_equal total, total'));
  assert.deepEqual(kinds(result), ['always_true']);
  assert.equal(result.weakened[0].line, 4);
}
{
  const before = lines(
    'class AddTest < Minitest::Test',
    '  it "adds" do',
    '    assert_equal 3, add(1, 2)',
    '  end',
    'end',
  );
  const after = lines(
    'class AddTest < Minitest::Test',
    '  it "adds" do',
    '    return',
    '    assert_equal 3, add(1, 2)',
    '  end',
    'end',
  );
  assert.equal(compare('ruby', before, after).weakened[0].line, 3);
}

// A case is read with the signature under its annotations, so tests that share an annotation line
// stay apart: two annotations on one line, a C# attribute with brackets in it, and a Dart test(
// whose name is on the next line.
const caseStatements = (id, text) => statementsWith(
  text, languages.find((l) => l.id === id), 'cases',
);
assert.deepEqual(caseStatements('java', lines(
  'class AddTest {',
  '  @Test @Transactional',
  '  void adds() {',
  '  }',
  '  @Test @Transactional',
  '  void subs() {',
  '  }',
  '}',
)), ['@Test @Transactional void adds() {', '@Test @Transactional void subs() {']);
assert.deepEqual(caseStatements('csharp', lines(
  'public class AddTests {',
  '    [Theory]',
  '    [InlineData(new[] { 1 })]',
  '    public void Adds(int n) {',
  '    }',
  '}',
)), ['[Theory] public void Adds(int n) {']);
assert.deepEqual(caseStatements('dart', lines(
  'void main() {',
  '  test(',
  "    'adds', () {",
  '    expect(add(1, 2), 3);',
  '  });',
  '}',
)), ["test( 'adds', () {"]);

// A plain language has no patterns, so nothing can be weakened.
quiet(compareTests(
  'it(x); expect(x).toBe(1);',
  '',
  parseLanguage({ id: 'plain', name: 'Plain', formatVersion: 1, extensions: ['.pl'] }, 'plain.json'),
));

console.log('test-compare ok');
