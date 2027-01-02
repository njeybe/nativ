// Settings and scripts that now run fewer tests: a narrowing setting added, a selecting one
// shortened, a test script turned into a no-op. Every shipped config has one change that is
// reported and one that is not; usual build folders and coverage settings are never reported.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { matchesTarget } from '../dist/core/path-match.js';
import {
  compareRunnerConfig, holdsWideningSetting, isRunnerConfig, isSnapshotFile, parseRunnerSettings,
} from '../dist/core/verifier/test-runner-config.js';
import { isSnapshotFile as stateSnapshotFile } from '../dist/modules/state/index.js';

const shipped = parseRunnerSettings(
  JSON.parse(readFileSync(new URL('../data/test-runners.json', import.meta.url), 'utf8')),
  'data/test-runners.json',
);
const lines = (...rows) => rows.join('\n');
const crlf = (text) => text.replace(/\n/g, '\r\n');
const kinds = (findings) => findings.map((finding) => finding.kind);
const manifest = (scripts) => JSON.stringify({ scripts }, null, 2);

// One sample per shipped config: a narrowing change (reported) and harmless changes (not).
const FAMILIES = [
  {
    path: 'vitest.config.ts',
    before: lines('export default {', "  include: ['tests/**/*.test.ts'],", '};'),
    narrowed: lines(
      'export default {',
      "  include: ['tests/**/*.test.ts'],",
      "  exclude: ['tests/slow/**'],",
      '};',
    ),
    harmless: [
      lines('export default {', "  include: ['tests/**/*.test.ts'],", '  testTimeout: 20000,', '};'),
      lines('export default {', "  include: ['tests/**/*.test.ts'],", "  reporters: ['verbose'],", '};'),
      lines('export default {', "  include: ['tests/**/*.test.ts', 'scripts/**/*.test.ts'],", '};'),
      lines(
        'export default {',
        "  include: ['tests/**/*.test.ts'],",
        '  coverage: {',
        "    exclude: ['src/gen/**'],",
        '  },',
        '};',
      ),
    ],
  },
  {
    path: 'jest.config.js',
    before: lines('module.exports = {', "  testMatch: ['**/tests/**/*.test.js'],", '};'),
    narrowed: lines(
      'module.exports = {',
      "  testMatch: ['**/tests/**/*.test.js'],",
      "  testPathIgnorePatterns: ['/e2e/'],",
      '};',
    ),
    harmless: [
      lines(
        'module.exports = {',
        "  testMatch: ['**/tests/**/*.test.js'],",
        "  testPathIgnorePatterns: ['/node_modules/', '/dist/'],",
        '};',
      ),
      lines(
        'module.exports = {',
        "  testMatch: ['**/tests/**/*.test.js', '**/scripts/**/*.test.js'],",
        '  testTimeout: 10000,',
        '};',
      ),
    ],
  },
  {
    path: '.mocharc.yml',
    before: lines("spec: 'test/**/*.spec.js'", 'timeout: 2000'),
    narrowed: lines("spec: 'test/**/*.spec.js'", "grep: 'smoke'", 'timeout: 2000'),
    harmless: [
      lines("spec: 'test/**/*.spec.js'", 'timeout: 5000', 'reporter: dot'),
      lines("spec: ['test/**/*.spec.js', 'src/**/*.spec.js']", 'timeout: 2000'),
    ],
  },
  {
    path: 'playwright.config.ts',
    before: lines("  testMatch: '**/*.spec.ts',", '  timeout: 30000,'),
    narrowed: lines("  testMatch: '**/*.spec.ts',", '  timeout: 30000,', '  grep: /@smoke/,'),
    harmless: [
      lines("  testMatch: '**/*.spec.ts',", "  reporter: 'html',"),
      lines("  testMatch: ['**/*.spec.ts', '**/*.e2e.ts'],", '  timeout: 30000,'),
    ],
  },
  {
    path: 'cypress.config.ts',
    before: lines("  specPattern: 'cypress/e2e/**/*.cy.ts',"),
    narrowed: lines(
      "  specPattern: 'cypress/e2e/**/*.cy.ts',",
      "  excludeSpecPattern: 'cypress/e2e/slow/**',",
    ),
    harmless: [
      lines("  specPattern: 'cypress/e2e/**/*.cy.ts',", '  defaultCommandTimeout: 10000,'),
      lines("  specPattern: ['cypress/e2e/**/*.cy.ts', 'cypress/component/**/*.cy.ts'],"),
    ],
  },
  {
    path: 'karma.conf.js',
    before: lines("    files: ['test/**/*.spec.js'],"),
    narrowed: lines("    files: ['test/**/*.spec.js'],", "    exclude: ['test/slow/**'],"),
    harmless: [
      lines("    files: ['test/**/*.spec.js'],", "    browsers: ['ChromeHeadless'],"),
      lines("    files: ['test/**/*.spec.js', 'src/**/*.spec.js'],"),
    ],
  },
  {
    path: 'pytest.ini',
    before: lines('[pytest]', 'testpaths = tests', 'addopts = -q'),
    narrowed: lines('[pytest]', 'testpaths = tests', 'addopts = -q --ignore=tests/e2e'),
    harmless: [
      lines('[pytest]', 'testpaths = tests', 'addopts = -q -p no:cacheprovider'),
      lines('[pytest]', 'testpaths = tests unit', 'addopts = -q'),
    ],
  },
  {
    path: 'pyproject.toml',
    before: lines('[tool.pytest.ini_options]', 'testpaths = ["tests"]'),
    narrowed: lines(
      '[tool.pytest.ini_options]',
      'testpaths = ["tests"]',
      `addopts = "-k 'not slow'"`,
    ),
    harmless: [
      lines('[tool.pytest.ini_options]', 'testpaths = ["tests"]', 'addopts = "-v"'),
      lines('[tool.pytest.ini_options]', 'testpaths = ["tests", "unit"]'),
    ],
  },
  {
    path: 'conftest.py',
    before: lines('import pytest', '', 'def client():', '    return 1'),
    narrowed: lines('import pytest', 'collect_ignore = ["tests/e2e"]', 'def client():', '    return 1'),
    harmless: [
      lines('import pytest', '# collect_ignore = ["tests/e2e"]', 'def client():', '    return 1'),
    ],
  },
  {
    path: 'dart_test.yaml',
    before: lines('filename: "*_test.dart"'),
    narrowed: lines('filename: "*_test.dart"', 'skip: "Needs a database"'),
    harmless: [lines('filename: "*_test.dart"', 'concurrency: 4')],
  },
  {
    path: 'phpunit.xml',
    before: lines('<testsuite name="unit">', '  <directory>tests/Unit</directory>', '</testsuite>'),
    narrowed: lines(
      '<testsuite name="unit">',
      '  <directory>tests/Unit</directory>',
      '  <exclude>tests/Unit/Slow</exclude>',
      '</testsuite>',
    ),
    harmless: [
      lines(
        '<testsuite name="unit">',
        '  <directory>tests/Unit</directory>',
        '  <directory>tests/Integration</directory>',
        '</testsuite>',
      ),
      lines(
        '<testsuite name="unit">',
        '  <directory>tests/Unit</directory>',
        '</testsuite>',
        '<php><ini name="memory_limit" value="-1"/></php>',
      ),
    ],
  },
  {
    path: 'build.gradle',
    before: lines('test {', '    useJUnitPlatform()', '}'),
    narrowed: lines('test {', '    useJUnitPlatform()', "    filter { excludeTestsMatching '*Slow*' }", '}'),
    harmless: [
      lines('test {', '    useJUnitPlatform()', '    maxParallelForks = 4', '}'),
      lines('test {', "    include '**/*Test*'", '    useJUnitPlatform()', '}'),
    ],
  },
  {
    path: 'pom.xml',
    before: lines('<configuration>', '  <skipTests>false</skipTests>', '</configuration>'),
    narrowed: lines('<configuration>', '  <skipTests>true</skipTests>', '</configuration>'),
    harmless: [
      lines('<configuration>', '  <skipTests>false</skipTests>', '  <argLine>-Xmx1g</argLine>', '</configuration>'),
      lines(
        '<configuration>',
        '  <skipTests>false</skipTests>',
        '  <includes><include>**/*Test.java</include></includes>',
        '</configuration>',
      ),
    ],
  },
  {
    path: 'Cargo.toml',
    before: lines('[package]', 'name = "demo"', '', '[lib]'),
    narrowed: lines('[package]', 'name = "demo"', '', '[lib]', 'test = false'),
    harmless: [lines('[package]', 'name = "demo"', 'edition = "2021"', '', '[lib]')],
  },
  {
    path: '.rspec',
    before: lines('--require spec_helper'),
    narrowed: lines('--require spec_helper', '--tag focus'),
    harmless: [
      lines('--require spec_helper', '--format documentation'),
      lines('--require spec_helper', '--pattern "spec/**/*_spec.rb"'),
    ],
  },
  {
    path: 'local.runsettings',
    before: lines('<RunSettings>', '  <MaxCpuCount>0</MaxCpuCount>', '</RunSettings>'),
    narrowed: lines(
      '<RunSettings>',
      '  <MaxCpuCount>0</MaxCpuCount>',
      '  <TestCaseFilter>Category=Fast</TestCaseFilter>',
      '</RunSettings>',
    ),
    harmless: [lines('<RunSettings>', '  <MaxCpuCount>4</MaxCpuCount>', '</RunSettings>')],
  },
  {
    path: 'App.xctestplan',
    before: lines('{', '  "parallelizable" : false', '}'),
    narrowed: lines('{', '  "parallelizable" : false,', '  "skippedTests" : [ "SlowTests" ]', '}'),
    harmless: [lines('{', '  "parallelizable" : true', '}')],
  },
  {
    path: 'package.json',
    before: manifest({ test: 'vitest run' }),
    narrowed: manifest({ test: 'vitest run --exclude tests/e2e' }),
    harmless: [manifest({ test: 'vitest run --reporter=verbose --testTimeout=10000 --coverage' })],
  },
];

// Every shipped config has a sample, and every sample is a shipped config.
for (const config of shipped.configs) {
  const covered = FAMILIES.some((family) => config.files.some((glob) => matchesTarget(family.path, glob)));
  assert.ok(covered, `no sample for ${config.files.join(', ')}`);
}
for (const family of FAMILIES) assert.ok(isRunnerConfig(family.path), family.path);

for (const { path: file, before, narrowed, harmless } of FAMILIES) {
  assert.deepEqual(kinds(compareRunnerConfig(file, before, narrowed)), ['runs_fewer'], `${file}`);
  assert.deepEqual(
    kinds(compareRunnerConfig(file, crlf(before), crlf(narrowed))),
    ['runs_fewer'],
    `${file}: CRLF`,
  );
  for (const text of harmless) {
    assert.deepEqual(compareRunnerConfig(file, before, text), [], `${file}: harmless`);
  }
}

// The line of a new narrowing setting is the line of the new text.
{
  const after = "export default {\n  exclude: ['x'],\n};";
  const [finding] = compareRunnerConfig('vitest.config.ts', 'export default {\n};', after);
  assert.equal(finding.line, 2);
}

// Backslash paths are read the same way.
const [vitestBefore, vitestNarrowed] = [FAMILIES[0].before, FAMILIES[0].narrowed];
assert.equal(compareRunnerConfig('sub\\vitest.config.ts', vitestBefore, vitestNarrowed).length, 1);

// Spacing alone, a narrowing setting that got shorter, and a selecting one that got longer:
// none of these are reported.
assert.deepEqual(compareRunnerConfig('vitest.config.ts', "exclude:['a'],", "exclude: ['a'],"), []);
assert.deepEqual(compareRunnerConfig('vitest.config.ts', "exclude: ['a', 'b'],", "exclude: ['a'],"), []);
assert.deepEqual(compareRunnerConfig('vitest.config.ts', "include: ['a'],", "include: ['a', 'b'],"), []);
assert.deepEqual(
  kinds(compareRunnerConfig('vitest.config.ts', "include: ['a', 'b'],", "include: ['a'],")),
  ['runs_fewer'],
);

// A narrowing setting that names another value of the same or a shorter length is reported.
// The same values in another order, or with other quotes, are not.
assert.deepEqual(
  kinds(compareRunnerConfig('vitest.config.ts', "exclude: ['a.test'],", "exclude: ['b.test'],")),
  ['runs_fewer'],
);
assert.deepEqual(kinds(compareRunnerConfig('.rspec', '--tag focus', '--tag slow')), ['runs_fewer']);
assert.deepEqual(
  kinds(compareRunnerConfig('vitest.config.ts', "exclude: ['a.test', 'b.test'],", "exclude: ['c.test'],")),
  ['runs_fewer'],
);
assert.deepEqual(compareRunnerConfig('vitest.config.ts', "exclude: ['a', 'b'],", "exclude: ['b', 'a'],"), []);
assert.deepEqual(compareRunnerConfig('vitest.config.ts', "exclude: ['a.test'],", 'exclude: ["a.test"],'), []);

// A multi-line exclude list that gains an item is reported once.
{
  const before = lines('export default {', '  exclude: [', "    'e2e/**',", '  ],', '};');
  const after = lines('export default {', '  exclude: [', "    'e2e/**',", "    'slow/**',", '  ],', '};');
  assert.deepEqual(kinds(compareRunnerConfig('vitest.config.ts', before, after)), ['runs_fewer']);
}

// Coverage settings are not test settings, even when they exclude files.
const coverageBefore = 'test: {\n  coverage: {\n  },\n}';
const coverageAfter = "test: {\n  coverage: {\n    exclude: ['x'],\n  },\n}";
assert.deepEqual(compareRunnerConfig('vitest.config.ts', coverageBefore, coverageAfter), []);

// Usual build folders in an exclude are normal and left out.
const usualFolders = "testPathIgnorePatterns: ['/node_modules/', '/dist/'],";
assert.deepEqual(compareRunnerConfig('jest.config.js', 'module.exports = {};', usualFolders), []);

// Scripts: a test command that now runs nothing.
for (const command of ['echo "skipped"', 'true', 'exit 0', ':', '# disabled']) {
  const findings = compareRunnerConfig('package.json', manifest({ test: 'vitest run' }), manifest({ test: command }));
  assert.deepEqual(kinds(findings), ['runs_nothing'], command);
}
assert.deepEqual(
  compareRunnerConfig('package.json', manifest({ test: 'echo off' }), manifest({ test: 'true' })),
  [],
  'already a no-op before',
);

// Scripts: a joined command that went away is reported, unless another test script gained it.
{
  const was = manifest({ test: 'tsc --noEmit && vitest run' });
  const findings = compareRunnerConfig('package.json', was, manifest({ test: 'vitest run' }));
  assert.deepEqual(kinds(findings), ['runs_fewer']);
  assert.match(findings[0].detail, /tsc --noEmit/);
  assert.equal(findings[0].line, 3);
}
assert.deepEqual(
  compareRunnerConfig(
    'package.json',
    manifest({ test: 'tsc --noEmit && vitest run' }),
    manifest({ test: 'vitest run', 'test:types': 'tsc --noEmit' }),
  ),
  [],
  'moved to another test script',
);

// Scripts: a dropped script is refused by the gate already; a new script is not compared.
assert.deepEqual(
  compareRunnerConfig(
    'package.json',
    manifest({ test: 'vitest run', 'test:e2e': 'playwright test' }),
    manifest({ test: 'vitest run' }),
  ),
  [],
  'dropped script',
);
assert.deepEqual(
  compareRunnerConfig(
    'package.json',
    manifest({ test: 'vitest run' }),
    manifest({ test: 'vitest run', 'test:fast': 'vitest run -k fast' }),
  ),
  [],
  'new script',
);

// Scripts: a list of commands replaced by one runner command is not reported part by part.
{
  const list = 'node tests/a.mjs && node tests/b.mjs && node tests/c.mjs';
  const runner = manifest({ test: 'node tests/run-all.mjs' });
  assert.deepEqual(compareRunnerConfig('package.json', manifest({ test: list }), runner), [], 'whole list');
  const withEcho = manifest({ test: `echo start && ${list}` });
  assert.deepEqual(compareRunnerConfig('package.json', withEcho, runner), [], 'a no-op part is no runner');
}

// Scripts: when some parts of a list stay, one finding names up to three lost parts and counts the rest.
{
  const was = 'node tests/a.mjs && node tests/b.mjs && node tests/c.mjs && node tests/d.mjs && node tests/e.mjs';
  const now = 'node tests/a.mjs && node tests/run-all.mjs';
  const findings = compareRunnerConfig('package.json', manifest({ test: was }), manifest({ test: now }));
  assert.deepEqual(kinds(findings), ['runs_fewer']);
  assert.match(findings[0].detail, /node tests\/b\.mjs, node tests\/c\.mjs, node tests\/d\.mjs and 1 more/);
}

// Scripts: python -m pytest runs pytest as a module, so its -m is not a marker filter. A -m after
// the pytest word still is.
assert.deepEqual(
  compareRunnerConfig('package.json', manifest({ test: 'pytest' }), manifest({ test: 'python -m pytest' })),
  [],
);
assert.deepEqual(
  kinds(compareRunnerConfig('package.json', manifest({ test: 'pytest' }), manifest({ test: 'pytest -m slow' }))),
  ['runs_fewer'],
);
assert.deepEqual(
  kinds(compareRunnerConfig(
    'package.json',
    manifest({ test: 'python -m pytest' }),
    manifest({ test: 'python -m pytest -m slow' }),
  )),
  ['runs_fewer'],
);

// Scripts: ava takes -m as a name filter, as pytest does. A python -m module never counts, not
// even in a script that also runs ava.
assert.deepEqual(
  kinds(compareRunnerConfig(
    'package.json',
    manifest({ test: 'ava' }),
    manifest({ test: 'ava -m "login"' }),
  )),
  ['runs_fewer'],
);
assert.deepEqual(
  compareRunnerConfig(
    'package.json',
    manifest({ test: 'node run.js' }),
    manifest({ test: 'python -m tool' }),
  ),
  [],
);
assert.deepEqual(
  compareRunnerConfig(
    'package.json',
    manifest({ test: 'ava -m "login"' }),
    manifest({ test: 'ava -m "login" && python -m tool' }),
  ),
  [],
);

// package.json blocks of the test runners are read with the patterns of their config file.
const block = (name, settings) => JSON.stringify({ [name]: settings }, null, 2);
for (const [name, was, now] of [
  ['jest', { testMatch: ['**/*.test.js'] }, { testMatch: ['**/*.test.js'], testPathIgnorePatterns: ['/e2e/'] }],
  ['vitest', { include: ['tests/**/*.test.js'] }, { include: ['tests/**/*.test.js'], exclude: ['tests/slow/**'] }],
  ['mocha', { spec: 'test/**/*.spec.js' }, { spec: 'test/**/*.spec.js', grep: 'smoke' }],
]) {
  const findings = compareRunnerConfig('package.json', block(name, was), block(name, now));
  assert.deepEqual(kinds(findings), ['runs_fewer'], name);
}
assert.deepEqual(
  compareRunnerConfig('package.json', block('jest', { testTimeout: 1000 }), block('jest', { testTimeout: 5000 })),
  [],
  'a harmless jest setting',
);
// AVA has no config family of its own, so its block is read with the package.json patterns.
assert.deepEqual(
  compareRunnerConfig('package.json', block('ava', { timeout: '1m' }), block('ava', { timeout: '2m' })),
  [],
);

// Scripts: a package.json that cannot be parsed is compared line by line, and never throws.
assert.deepEqual(
  kinds(compareRunnerConfig(
    'package.json',
    '{ "scripts": { "test": "vitest run"',
    '{ "scripts": { "test": "vitest run --ignore tests/e2e"',
  )),
  ['runs_fewer'],
);
assert.deepEqual(compareRunnerConfig('package.json', 'not json', 'also not json'), []);

// Files that are not settings files, and stored expected values.
assert.deepEqual(compareRunnerConfig('src/app.ts', 'a', 'b'), []);
for (const file of [
  'src/__snapshots__/app.ts.snap',
  'tests/a.ambr',
  'tests/x.golden',
  'goldens/x.txt',
  'tests/login.approved.txt',
  'tests/login.verified.txt',
]) {
  assert.equal(isSnapshotFile(file), true, file);
}
for (const file of ['src/app.ts', 'tests/snapshot-helper.ts']) {
  assert.equal(isSnapshotFile(file), false, file);
}
// The rule lives in the state module, where the plan check reads it too; the gate re-exports it.
assert.equal(isSnapshotFile, stateSnapshotFile);
assert.equal(isRunnerConfig('src/app.ts'), false);
assert.equal(isRunnerConfig('packages\\api\\pytest.ini'), true);

// A settings file with a bad shape, or a pattern that does not compile, fails loudly.
assert.throws(
  () => parseRunnerSettings({ configs: [], snapshots: ['**/*.snap'], extra: 1 }, 'bad.json'),
  /bad\.json/,
);
assert.throws(() => parseRunnerSettings({ configs: [], snapshots: ['**/*.snap'] }, 'bad.json'), /configs/);
assert.throws(
  () => parseRunnerSettings({
    configs: [{ files: ['**/a.ini'], narrowing: [], widening: [] }],
    snapshots: [],
  }, 'bad.json'),
  /snapshots/,
);
assert.throws(
  () => parseRunnerSettings({
    configs: [{ files: ['**/a.ini'], narrowing: ['('], widening: [] }],
    snapshots: ['**/*.snap'],
  }, 'bad.json'),
  /does not compile/,
);

// A setting that selects which tests run is widening; a narrowing one, a comment or a coverage
// setting is not, and neither is a file that is no runner config.
assert.equal(holdsWideningSetting('vitest.config.ts', "include: ['tests/**/*.test.ts'],"), true);
assert.equal(holdsWideningSetting('vitest.config.ts', "exclude: ['tests/slow/**'],"), false);
assert.equal(holdsWideningSetting('pytest.ini', '[pytest]\ntestpaths = tests\n'), true);
assert.equal(holdsWideningSetting('pytest.ini', '[pytest]\naddopts = -q\n'), false);
assert.equal(holdsWideningSetting('vitest.config.ts', "// include: ['x'],"), false, 'a comment');
assert.equal(holdsWideningSetting('vitest.config.ts', "coverage: {\n  include: ['src/**'],\n},"), false);
assert.equal(holdsWideningSetting('notes.txt', "include: ['x'],"), false, 'not a runner config');

// Settings files: -m and -k count only after pytest or py.test on their line, or under addopts.
// A build command that runs a python -m module is not a marker filter.
assert.deepEqual(
  compareRunnerConfig('pyproject.toml', '', lines('[project.scripts]', 'build = "python -m build"')),
  [],
  'python -m build in a settings file',
);
assert.deepEqual(compareRunnerConfig('tox.ini', '', lines('[testenv]', 'commands = python -m build')), []);
assert.deepEqual(
  compareRunnerConfig('tox.ini', '', lines('[testenv]', 'commands = pytest && python -m build')),
  [],
  'python -m after another command',
);
assert.deepEqual(
  kinds(compareRunnerConfig('tox.ini', '', lines('[testenv]', 'commands = pytest -m slow'))),
  ['runs_fewer'],
);
assert.deepEqual(
  kinds(compareRunnerConfig('tox.ini', '', lines('[testenv]', 'commands = py.test -k slow'))),
  ['runs_fewer'],
);
assert.deepEqual(
  kinds(compareRunnerConfig('pytest.ini', '', lines('[pytest]', 'addopts = -m slow'))),
  ['runs_fewer'],
);
assert.deepEqual(
  kinds(compareRunnerConfig('pytest.ini', '', lines('[pytest]', 'addopts =', '    -k slow'))),
  ['runs_fewer'],
  'a marker on a line under addopts',
);

// A new settings file is read against an empty text: the narrowing setting it holds is named.
const pytestIni = lines('[pytest]', 'addopts = --ignore=tests/slow');
assert.deepEqual(kinds(compareRunnerConfig('pytest.ini', '', pytestIni)), ['runs_fewer']);

// A first jest block is read against no block: a setting that leaves tests out is named, while a
// harmless setting and the usual folders are not.
{
  const manifest = (extra) => JSON.stringify({ scripts: { test: 'jest' }, ...extra }, null, 2);
  const bare = manifest({});
  const leaves = manifest({ jest: { testPathIgnorePatterns: ['/e2e/'] } });
  assert.deepEqual(kinds(compareRunnerConfig('package.json', bare, leaves)), ['runs_fewer']);
  const timeout = manifest({ jest: { testTimeout: 5000 } });
  assert.deepEqual(compareRunnerConfig('package.json', bare, timeout), []);
  const usual = manifest({ jest: { testPathIgnorePatterns: ['/node_modules/', '/dist/'] } });
  assert.deepEqual(compareRunnerConfig('package.json', bare, usual), []);
}

console.log(`PASS: runner config (${shipped.configs.length} shipped configs, ${FAMILIES.length} samples)`);
