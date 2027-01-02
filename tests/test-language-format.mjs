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
];
for (const [name, mutate, mentions] of bad) {
  const language = valid();
  mutate(language);
  assert.throws(() => parseLanguage(language, 'demo.json'), (e) =>
    e.message.includes('demo.json') && mentions.every((text) => e.message.includes(text)), name);
}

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
    'csharp', 'go', 'java', 'javascript', 'kotlin', 'php', 'python', 'ruby',
  ]);
}

const shipped = loadShippedLanguages(fromDist);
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

console.log('language-format ok');
