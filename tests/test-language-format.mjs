// Language format: valid and refused definitions, loader folders, shared extensions, shipped data.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { isTestFile, measureTestSuite } from '../dist/governor/test-integrity.js';
import { parseLanguage } from '../dist/core/languages/language-schema.js';
import { languageOf, loadLanguagesFrom, loadShippedLanguages } from '../dist/core/languages/language-loader.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const valid = () => ({
  id: 'demo',
  name: 'Demo',
  formatVersion: 1,
  extensions: ['.demo'],
  tests: { assertions: ['\\bexpect\\('], cases: ['\\btest\\('], skipped: [], focused: [] },
});
const warnLists = () => ({
  files: [], assertions: [], cases: [], skipped: [], focused: [], alwaysTrue: [], earlyReturn: [],
});

assert.equal(parseLanguage(valid(), 'demo.json').id, 'demo');

// Each refusal names the file and the field, or the pattern, that broke.
const bad = [
  ['unknown field', (l) => { l.color = 'red'; }, ['color']],
  ['wrong formatVersion', (l) => { l.formatVersion = 2; }, ['formatVersion']],
  ['no extensions', (l) => { l.extensions = []; }, ['extensions']],
  ['extension without a dot', (l) => { l.extensions = ['demo']; }, ['extensions']],
  ['uppercase extension', (l) => { l.extensions = ['.DEMO']; }, ['extensions']],
  ['missing focused list', (l) => { delete l.tests.focused; }, ['tests.focused']],
  ['unknown test list', (l) => { l.tests.commands = []; }, ['commands']],
  ['pattern that does not compile', (l) => { l.tests.cases = ['(']; }, ['tests.cases', '"("']],
  ['syntax with an empty marker', (l) => {
    l.syntax = { lineComments: [''], blockComments: [], strings: [] };
  }, ['syntax.lineComments']],
  ['syntax without strings', (l) => {
    l.syntax = { lineComments: [], blockComments: [] };
  }, ['syntax.strings']],
  ['regexLiterals that is not a boolean', (l) => {
    l.syntax = { lineComments: [], blockComments: [], strings: [], regexLiterals: 'yes' };
  }, ['syntax.regexLiterals']],
  ['atLineStart that is not a list', (l) => {
    l.syntax = { lineComments: [], blockComments: [], strings: [], atLineStart: '=begin' };
  }, ['syntax.atLineStart']],
  ['notComments with an empty marker', (l) => {
    l.syntax = { lineComments: [], blockComments: [], strings: [], notComments: [''] };
  }, ['syntax.notComments']],
  ['misspelled syntax field', (l) => {
    l.syntax = { lineComments: [], blockComments: [], strings: [], notComment: ['#['] };
  }, ['notComment']],
  ['block comment that is not a pair', (l) => {
    l.syntax = { lineComments: [], blockComments: [['/*']], strings: [] };
  }, ['syntax.blockComments']],
  ['string with an unknown field', (l) => {
    l.syntax = { lineComments: [], blockComments: [], strings: [{ open: '"', close: '"', color: 'red' }] };
  }, ['color']],
  ['warnTests without files', (l) => {
    l.warnTests = warnLists();
    delete l.warnTests.files;
  }, ['warnTests.files']],
  ['warn pattern that does not compile', (l) => {
    l.warnTests = { ...warnLists(), alwaysTrue: ['('] };
  }, ['warnTests.alwaysTrue', '"("']],
  ['unknown warn list', (l) => { l.warnTests = { ...warnLists(), commands: [] }; }, ['commands']],
];
for (const [name, mutate, mentions] of bad) {
  const language = valid();
  mutate(language);
  assert.throws(() => parseLanguage(language, 'demo.json'), (e) =>
    e.message.includes('demo.json') && mentions.every((text) => e.message.includes(text)), name);
}

// "tests", "syntax" and "warnTests" are optional; a language may have any of them, or none.
const withoutTests = valid();
delete withoutTests.tests;
assert.equal(parseLanguage(withoutTests, 'demo.json').tests, undefined);

const withNewFields = {
  ...withoutTests,
  syntax: {
    lineComments: ['//'],
    blockComments: [['/*', '*/']],
    strings: [{ open: '"', close: '"', escape: '\\' }, { open: '`', close: '`', multiline: true }],
    regexLiterals: true,
    atLineStart: ['/*'],
    notComments: ['#['],
  },
  warnTests: { ...warnLists(), alwaysTrue: ['\\btrue\\b'] },
};
assert.deepEqual(parseLanguage(withNewFields, 'demo.json').syntax.blockComments, [['/*', '*/']]);
assert.equal(parseLanguage(withNewFields, 'demo.json').syntax.regexLiterals, true);
assert.deepEqual(parseLanguage(withNewFields, 'demo.json').syntax.atLineStart, ['/*']);
assert.deepEqual(parseLanguage(withNewFields, 'demo.json').syntax.notComments, ['#[']);

// Folder loading: a missing folder, bad files, a shared extension, lookup by extension.
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'languages-'));
const missing = path.join(tmp, 'missing');
assert.throws(() => loadLanguagesFrom(missing), (e) => e.message.includes(missing));

const dir = path.join(tmp, 'languages');
fs.mkdirSync(dir);
const write = (name, text) => fs.writeFileSync(path.join(dir, name), text);
const writeLanguage = (name, language) => write(name, JSON.stringify(language));

writeLanguage('demo.json', valid());
const languages = loadLanguagesFrom(dir);
assert.deepEqual(languages.map((l) => l.id), ['demo']);
assert.equal(languageOf('src/app.demo', languages)?.id, 'demo');
assert.equal(languageOf('SRC/APP.DEMO', languages)?.id, 'demo');
assert.equal(languageOf('notes.txt', languages), null);

writeLanguage('other.json', { ...valid(), id: 'other' });
assert.throws(() => loadLanguagesFrom(dir), (e) =>
  e.message.includes('demo.json') && e.message.includes('other.json'));
fs.rmSync(path.join(dir, 'other.json'));

writeLanguage('broken.json', { ...valid(), id: 'other', extensions: ['.other'] });
assert.throws(() => loadLanguagesFrom(dir), (e) => e.message.includes('broken.json') && e.message.includes('id'));

writeLanguage('broken.json', { ...valid(), id: 'broken', extensions: ['.broken'], commands: [] });
assert.throws(() => loadLanguagesFrom(dir), (e) =>
  e.message.includes('broken.json') && e.message.includes('commands'));

write('broken.json', '{nope');
assert.throws(() => loadLanguagesFrom(dir), /broken\.json.*not valid JSON/);
fs.rmSync(tmp, { recursive: true, force: true });

// The shipped definitions load from the source layout and from the built layout alike.
const fromSrc = pathToFileURL(path.join(root, 'src', 'core', 'languages', 'language-loader.ts')).href;
const fromDist = pathToFileURL(path.join(root, 'dist', 'core', 'languages', 'language-loader.js')).href;
for (const moduleUrl of [fromSrc, fromDist]) {
  assert.deepEqual(loadShippedLanguages(moduleUrl).map((l) => l.id).sort(), [
    'csharp', 'dart', 'go', 'java', 'javascript', 'kotlin', 'objective-c', 'php', 'python', 'ruby',
    'rust', 'swift',
  ]);
}

const shipped = loadShippedLanguages(fromDist);
// JavaScript and Ruby read a slash as a pattern wherever an expression can start.
for (const id of ['javascript', 'ruby']) {
  assert.equal(shipped.find((l) => l.id === id).syntax.regexLiterals, true, id);
}
assert.equal(languageOf('src/app.tsx', shipped)?.id, 'javascript');
assert.equal(languageOf('tests/test_app.py', shipped)?.id, 'python');
assert.equal(languageOf('README.md', shipped), null);

// Each JavaScript extension is one the integrity check already treats as test code.
const javascript = shipped.find((l) => l.id === 'javascript');
for (const extension of javascript.extensions) {
  assert.equal(isTestFile(`tests/sample${extension}`), true, extension);
}

// The shipped patterns count the same as measureTestSuite on the same source.
const countsWith = (language, source) => {
  const count = (patterns) => patterns.reduce(
    (total, pattern) => total + (source.match(new RegExp(pattern, 'gm')) || []).length, 0);
  return {
    assertions: count(language.tests.assertions),
    testCases: count(language.tests.cases),
    skipped: count(language.tests.skipped),
    focused: count(language.tests.focused),
  };
};
const jsSample = [
  "describe('math', () => {",
  "  it('adds', () => { expect(1 + 1).toBe(2); assert.equal(2, 2); assert(true); t.is(1, 1); });",
  "  test.each([1])('n', () => {});",
  "  it.skip('later', () => {});",
  "  xit('old', () => {});",
  "  it.only('focus', () => {});",
  '});',
].join('\n');
assert.deepEqual(countsWith(javascript, jsSample), measureTestSuite(jsSample, 'tests/sample.js'));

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
const python = shipped.find((l) => l.id === 'python');
assert.deepEqual(countsWith(python, pythonSample), measureTestSuite(pythonSample, 'tests/sample.py'));

// A module with no data folder above it fails loudly instead of returning an empty list.
const lonely = fs.mkdtempSync(path.join(os.tmpdir(), 'languages-none-'));
const lonelyModule = path.join(lonely, 'a', 'b', 'c', 'd', 'language-loader.js');
assert.throws(() => loadShippedLanguages(pathToFileURL(lonelyModule).href), /data/);
fs.rmSync(lonely, { recursive: true, force: true });

// A language without "tests" refuses nothing: its files are no test files and its counts cannot
// be measured. A copy of the build with one such shipped language shows it.
const copy = fs.mkdtempSync(path.join(os.tmpdir(), 'languages-copy-'));
try {
  fs.cpSync(path.join(root, 'dist'), path.join(copy, 'dist'), { recursive: true });
  fs.cpSync(path.join(root, 'data'), path.join(copy, 'data'), { recursive: true });
  fs.copyFileSync(path.join(root, 'package.json'), path.join(copy, 'package.json'));
  const plainLanguage = { id: 'plain', name: 'Plain', formatVersion: 1, extensions: ['.plain'] };
  const plainFile = path.join(copy, 'data', 'languages', 'plain.json');
  fs.writeFileSync(plainFile, JSON.stringify(plainLanguage));
  fs.symlinkSync(path.join(root, 'node_modules'), path.join(copy, 'node_modules'), 'junction');
  const builtFile = path.join(copy, 'dist', 'governor', 'test-integrity.js');
  const built = await import(pathToFileURL(builtFile).href);
  assert.equal(built.isTestFile('tests/sample.js'), true);
  assert.equal(built.isTestFile('tests/sample.plain'), false);
  assert.throws(() => built.measureTestSuite('x', 'tests/sample.plain'), /cannot be measured/);
} finally {
  fs.rmSync(copy, { recursive: true, force: true });
}

console.log('language-format ok');
