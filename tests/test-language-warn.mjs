// Warn-only patterns: each shipped language names its test files, and for each kind a sample line
// that must match and one that must not. A language with "tests" is also matched by those lists.
import assert from 'node:assert/strict';
import { loadShippedLanguages } from '../dist/core/languages/language-loader.js';

const KINDS = ['assertions', 'cases', 'skipped', 'focused', 'alwaysTrue', 'earlyReturn'];
// Checks, tests and skip markers are found in every sample, by "tests" or by "warnTests".
const SAMPLED = ['assertions', 'cases', 'skipped'];
// A new language has no "tests": its refusals stay as they were, and its checks only warn.
const NEW_LANGUAGES = ['dart', 'swift', 'rust', 'objective-c'];

// Per language: test paths, paths that are not tests, and per kind the lines that must match
// ("match") and the lines that must not ("miss").
const SPECS = {
  javascript: {
    tests: ['src/__tests__/app.js', 'cypress/e2e/login.js', 'e2e/app.js'],
    plain: ['src/app.js'],
    assertions: { match: ["  user.name.should.equal('a');"], miss: ["  user.name.equal('a');"] },
    cases: { match: ["  it('adds', () => {});"], miss: ['  items.forEach(() => {});'] },
    skipped: {
      match: ["  it('later', { skip: true }, () => {});", '  this.skip();'],
      miss: ["  it('adds', { timeout: 1000 }, () => {});"],
    },
    alwaysTrue: {
      match: ['  assert.equal(1, 1);', '  assert.ok(true);', '  expect(true).toBe(true);'],
      miss: ['  assert.equal(1, 2);', '  assert.ok(flag);', '  expect(flag).toBe(true);'],
    },
    earlyReturn: { match: ['  return;', '  return'], miss: ['  return value;'] },
  },
  python: {
    tests: ['tests/test_app.py', 'src/app_test.py'],
    plain: ['src/app.py', 'tests/helpers.py'],
    assertions: {
      match: ['        self.assertEqual(total, 3)', '    with pytest.raises(ValueError):'],
      miss: ['        total = add(1, 2)'],
    },
    cases: { match: ['def test_adds():'], miss: ['def add(a, b):'] },
    skipped: {
      match: ['@pytest.mark.xfail', '@unittest.skip("later")', '@skipIf(True, "later")', '@expectedFailure'],
      miss: ['def test_adds():', '@pytest.fixture'],
    },
    alwaysTrue: {
      match: ['assert True', 'self.assertTrue(True)', 'self.assertEqual(1, 1)', 'assert 2 == 2'],
      miss: ['assert total == 3', 'self.assertTrue(flag)', 'self.assertEqual(1, 2)'],
    },
    earlyReturn: { match: ['        return'], miss: ['        return total'] },
  },
  dart: {
    tests: ['test/app_test.dart', 'lib/widget_test.dart'],
    plain: ['lib/app.dart', 'lib/test_helpers.dart'],
    assertions: {
      match: ['  expect(add(1, 2), 3);', '  await expectLater(future, completes);', '  verify(m.save());'],
      miss: ['  final total = add(1, 2);'],
    },
    cases: {
      match: ["  test('adds', () {", "  group('math', () {", "  testWidgets('shows', (t) async {"],
      miss: ['  print(values);'],
    },
    skipped: { match: ["  test('later', () {}, skip: 'later');"], miss: ["  test('adds', () {});"] },
    focused: {
      match: ["  test('one', () {}, solo: true);"],
      miss: ["  test('one', () {}, solo: false);"],
    },
    alwaysTrue: {
      match: ['  expect(1, 1);', '  expect(true, isTrue);'],
      miss: ['  expect(1, 2);', '  expect(flag, isTrue);'],
    },
    earlyReturn: { match: ['    return;'], miss: ['    return value;'] },
  },
  swift: {
    tests: ['Tests/MathTests.swift', 'AppTests/Math.swift', 'Sources/MathTests.swift'],
    plain: ['Sources/Math.swift', 'Sources/Testing/Math.swift'],
    assertions: {
      match: [
        '        XCTAssertEqual(add(1, 2), 3)',
        '        XCTFail("no")',
        '        #expect(add(1, 2) == 3)',
        '        #require(value)',
      ],
      miss: ['        let total = add(1, 2)'],
    },
    cases: { match: ['    func testAdds() throws {', '    @Test func adds() {'], miss: ['    func testing() {'] },
    skipped: {
      match: ['        throw XCTSkip("later")', '    @Test(.disabled("later")) func later() {'],
      miss: ['        XCTAssertTrue(flag)'],
    },
    alwaysTrue: {
      match: ['        XCTAssertTrue(true)', '        XCTAssertEqual(1, 1)', '        #expect(true)'],
      miss: ['        XCTAssertEqual(1, 2)', '        XCTAssertTrue(flag)', '        #expect(flag == true)'],
    },
    earlyReturn: { match: ['        return'], miss: ['        return total'] },
  },
  'objective-c': {
    tests: ['Tests/MathTests.m', 'AppTests/MathTests.mm', 'Sources/MathTests.m'],
    plain: ['Sources/Math.m', 'Sources/Tester.mm'],
    assertions: {
      match: ['    XCTAssertEqual(add(1, 2), 3);', '    XCTFail(@"no");'],
      miss: ['    NSInteger total = add(1, 2);'],
    },
    cases: { match: ['- (void)testAdds {', '- (void)testAddsNumbers'], miss: ['- (void)testing {'] },
    skipped: { match: ['    XCTSkip(@"later");'], miss: ['    XCTAssertTrue(flag);'] },
    alwaysTrue: {
      match: ['    XCTAssertTrue(YES);', '    XCTAssertEqual(1, 1);'],
      miss: ['    XCTAssertEqual(1, 2);', '    XCTAssertTrue(flag);'],
    },
    earlyReturn: { match: ['    return;'], miss: ['    return total;'] },
  },
  rust: {
    tests: ['tests/math.rs', 'crates/app/tests/api.rs'],
    plain: ['src/math.rs', 'src/tests.rs'],
    assertions: {
      match: ['    assert_eq!(add(1, 2), 3);', '    assert!(total > 0);', '    assert_ne!(a, b);'],
      miss: ['    let total = add(1, 2);'],
    },
    cases: { match: ['    #[test]', '    #[tokio::test]'], miss: ['    #[derive(Debug)]'] },
    skipped: { match: ['    #[ignore]', '    #[ignore = "slow"]'], miss: ['    #[test]'] },
    alwaysTrue: {
      match: ['    assert!(true);', '    assert_eq!(1, 1);'],
      miss: ['    assert_eq!(1, 2);', '    assert!(flag);'],
    },
    earlyReturn: { match: ['        return;'], miss: ['        return total;'] },
  },
  kotlin: {
    tests: ['src/test/kotlin/Math.kt', 'app/MathTest.kt', 'api/ApiIT.kt', 'src/androidTest/Login.kt'],
    plain: ['src/main/kotlin/Math.kt', 'src/main/kotlin/Testing.kt'],
    assertions: {
      match: [
        '        assertEquals(2, add(1, 1))',
        '        assertThat(total, greaterThan(0))',
        '        assertThrows<IllegalStateException> { run() }',
        '        total shouldBe 3',
      ],
      miss: ['        val total = add(1, 1)'],
    },
    cases: {
      match: [
        '    @Test',
        '    @Test fun adds() {',
        '    @ParameterizedTest',
        '    @RepeatedTest(3)',
        '    @TestFactory',
      ],
      miss: ['    @Before fun setUp() {', '    @TestFactoryHelper fun helper() {'],
    },
    skipped: { match: ['    @Disabled("later")', '    @Ignore'], miss: ['    @Before fun setUp() {'] },
    alwaysTrue: {
      match: ['        assertEquals(1, 1)', '        assertTrue(true)'],
      miss: ['        assertEquals(1, 2)', '        assertTrue(flag)'],
    },
    earlyReturn: { match: ['    return', '    return;'], miss: ['    return total'] },
  },
  java: {
    tests: ['src/test/java/MathTest.java', 'app/MathTests.java', 'api/ApiIT.java', 'src/androidTest/Login.java'],
    plain: ['src/main/java/Math.java', 'src/main/java/Testing.java'],
    assertions: {
      match: [
        '    assertEquals(2, add(1, 1));',
        '    assertThat(total, is(2));',
        '    assertThrows(IllegalStateException.class, () -> run());',
      ],
      miss: ['    int total = add(1, 1);'],
    },
    cases: {
      match: [
        '    @Test',
        '    @Test void adds() {',
        '    @ParameterizedTest',
        '    @RepeatedTest(3)',
        '    @TestFactory',
      ],
      miss: ['    @Before void setUp() {', '    @TestFactoryHelper void helper() {'],
    },
    skipped: { match: ['    @Disabled("later")', '    @Ignore'], miss: ['    @Before void setUp() {'] },
    alwaysTrue: {
      match: ['    assertEquals(1, 1);', '    assertTrue(true);'],
      miss: ['    assertEquals(1, 2);', '    assertTrue(flag);'],
    },
    earlyReturn: { match: ['    return;'], miss: ['    return total;'] },
  },
  csharp: {
    tests: ['Tests/MathTests.cs', 'Api/ApiIT.cs', 'src/test/Math.cs', 'src/Math.Test.cs'],
    plain: ['src/Math.cs', 'src/Testing.cs'],
    assertions: {
      match: [
        '        Assert.Equal(2, Add(1, 1));',
        '        Assert.That(total, Is.EqualTo(2));',
        '        result.Should().Be(2);',
      ],
      miss: ['        var total = Add(1, 1);'],
    },
    cases: { match: ['    [Fact]', '    [Theory]', '    [Test]', '    [TestMethod]'], miss: ['    [Serializable]'] },
    skipped: { match: ['    [Fact(Skip = "later")]', '    [Ignore("later")]'], miss: ['    [Fact]'] },
    alwaysTrue: {
      match: ['        Assert.True(true);', '        Assert.Equal(1, 1);', '        Assert.AreEqual(1, 1);'],
      miss: ['        Assert.Equal(1, 2);', '        Assert.True(flag);'],
    },
    earlyReturn: { match: ['        return;'], miss: ['        return total;'] },
  },
  go: {
    tests: ['math_test.go', 'internal/api/api_test.go'],
    plain: ['math.go', 'internal/api/testdata.go'],
    assertions: {
      match: ['\tt.Errorf("sum: %d", got)', '\tt.Fatal("boom")', '\trequire.NoError(t, err)'],
      miss: ['\tgot := add(1, 1)'],
    },
    cases: { match: ['func TestAdds(t *testing.T) {'], miss: ['func helper(t *testing.T) {'] },
    skipped: { match: ['\tt.Skip("later")', '\tt.SkipNow()'], miss: ['\tt.Log("later")'] },
    alwaysTrue: {
      match: ['\tassert.True(t, true)', '\tassert.Equal(t, 1, 1)', '\trequire.Equal(t, 1, 1)'],
      miss: ['\tassert.Equal(t, 1, 2)', '\tassert.True(t, ok)'],
    },
    earlyReturn: { match: ['\treturn'], miss: ['\treturn got'] },
  },
  ruby: {
    tests: ['spec/math_spec.rb', 'test/math_test.rb'],
    plain: ['lib/math.rb', 'lib/spec_helper.rb'],
    assertions: {
      match: [
        '    assert_equal 2, add(1, 1)',
        '    refute_nil value',
        '    expect(add(1, 1)).to eq 2',
        '    result.should eq 2',
      ],
      miss: ['    total = add(1, 1)'],
    },
    cases: { match: ['  it "adds" do', '  describe Math do'], miss: ['  items.each do |item|'] },
    skipped: {
      match: ['  skip "later"', '  pending "later"', '  xit "later" do'],
      miss: ['  skipped = true'],
    },
    focused: { match: ['  fit "adds" do', '  it "adds", :focus do'], miss: ['  it "adds" do'] },
    alwaysTrue: {
      match: ['    assert_equal(1, 1)', '    assert true', '    expect(1).to eq(1)'],
      miss: ['    assert_equal(1, 2)', '    assert flag', '    expect(flag).to eq(true)'],
    },
    earlyReturn: { match: ['    return'], miss: ['    return total'] },
  },
  php: {
    tests: ['tests/MathTest.php', 'tests/Unit/AppTest.php'],
    plain: ['src/Math.php', 'src/Testing.php'],
    assertions: {
      match: [
        '        $this->assertSame(2, add(1, 1));',
        '        self::assertTrue($ok);',
        '        expect(add(1, 1))->toBe(2);',
      ],
      miss: ['        $total = add(1, 1);'],
    },
    cases: {
      match: ['    public function testAdds()', '    #[Test]', '    /** @test */'],
      miss: ['    public function add()'],
    },
    skipped: {
      match: ["        $this->markTestSkipped('later');", "        $this->markTestIncomplete('later');"],
      miss: ['        $this->assertTrue($ok);'],
    },
    focused: { match: ["it('adds', fn () => 1)->only();"], miss: ["it('adds', fn () => 1);"] },
    alwaysTrue: {
      match: [
        '        $this->assertTrue(true);',
        '        $this->assertEquals(1, 1);',
        '        expect(true)->toBeTrue();',
      ],
      miss: [
        '        $this->assertEquals(1, 2);',
        '        $this->assertTrue($ok);',
        '        expect($ok)->toBeTrue();',
      ],
    },
    earlyReturn: { match: ['        return;'], miss: ['        return $total;'] },
  },
};

const languages = loadShippedLanguages();
const compile = (pattern) => new RegExp(pattern, 'm');
const matchesAny = (patterns, text) => patterns.some((pattern) => compile(pattern).test(text));
const toPosix = (file) => file.replace(/\\/g, '/');

for (const [id, spec] of Object.entries(SPECS)) {
  const language = languages.find((l) => l.id === id);
  assert.ok(language, `${id} is a shipped language`);
  assert.equal(language.tests === undefined, NEW_LANGUAGES.includes(id), `${id}: tests`);
  const warn = language.warnTests;
  assert.ok(warn, `${id} has warnTests`);

  for (const file of spec.tests) assert.ok(matchesAny(warn.files, toPosix(file)), `${id}: ${file} is a test`);
  for (const file of spec.plain) assert.ok(!matchesAny(warn.files, toPosix(file)), `${id}: ${file} is not`);
  for (const pattern of warn.files) {
    assert.ok(spec.tests.some((file) => compile(pattern).test(file)), `${id}: no test path for ${pattern}`);
  }

  for (const kind of KINDS) {
    if (!SAMPLED.includes(kind) && !warn[kind].length) continue;
    const lines = spec[kind];
    assert.ok(lines, `${id}: ${kind} has patterns but no sample lines`);
    const patterns = [...(language.tests?.[kind] ?? []), ...warn[kind]];
    for (const text of lines.match) {
      assert.ok(matchesAny(patterns, text), `${id} ${kind} does not match: ${text}`);
      if (warn[kind].length) assert.ok(matchesAny(warn[kind], text), `${id} warn ${kind}: ${text}`);
    }
    for (const text of lines.miss) assert.ok(!matchesAny(patterns, text), `${id} ${kind} matches: ${text}`);
  }
}

console.log('language-warn ok');
