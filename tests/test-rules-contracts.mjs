import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { readContractFacts } from '../dist/core/rules/contract-facts.js';
import { parseRules } from '../dist/core/rules/rule-config.js';
import { memoryFiles } from '../dist/core/rules/rule-files.js';
import { evaluateRules } from '../dist/core/rules/run-rules.js';
import { statePath, resolveState } from '../dist/modules/state/index.js';

const common = { files: ['src/**'], reason: 'Use approved names.', fix: 'Check the contract.' };
const rules = parseRules([
  { ...common, id: 'DATA-002', check: 'db-tables' },
  { ...common, id: 'PROJECT-101', check: 'design-tokens' },
]);
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'rules-facts-'));
process.env.NATIV_HOME = path.join(temp, 'home');
let facts;
try {
  const root = path.join(temp, 'project');
  fs.mkdirSync(root);
  const state = resolveState(root);
  const db = statePath(state, 'dbSchema');
  const ui = statePath(state, 'uiSpecs');
  fs.mkdirSync(path.dirname(db), { recursive: true });
  fs.writeFileSync(db, '{"tables":[{"name":"example_entity"}]}');
  fs.writeFileSync(ui, '## Design Tokens\n--color: <value>;\n## Layout\n--test: #fff;');
  assert.deepEqual(readContractFacts(root), { tables: null, colors: null });
  fs.writeFileSync(db, '{"tables":[{"name":"Users"}]}');
  assert.deepEqual(readContractFacts(root).tables, new Set(['users']));
  fs.writeFileSync(db, '{"tables":{"users":{}}}');
  fs.writeFileSync(ui, '## Design Tokens\n--brand: #1D4ED8;\n--brand: #ABC;\n--fg: RGB(0   0 0);');
  facts = readContractFacts(root);
  assert.deepEqual(facts.tables, new Set(['users']));
  assert.deepEqual(facts.colors.get('--brand'), new Set(['#1d4ed8', '#aabbcc']));
  fs.writeFileSync(db, '{');
  assert.throws(() => readContractFacts(root), /db_schema.json/);
} finally {
  fs.rmSync(temp, { recursive: true, force: true });
}

function run(text, ext = 'css') {
  const files = memoryFiles({ ['src/a.' + ext]: text });
  return evaluateRules(rules, files, { facts: () => facts }).open.map((hit) => hit.message);
}
assert.deepEqual(run('"SELECT id FROM users"', 'js'), []);
assert.deepEqual(run('`SELECT * FROM user_profile JOIN user_profile`', 'ts'),
  ['table user_profile is not in the database contract']);
for (const targets of [undefined, ['src/a.ts']]) {
  const files = memoryFiles({ 'src/a.ts': '"SELECT * FROM bad"; "#abc"' });
  const report = evaluateRules(rules, files, { targets, facts: () => ({ tables: null, colors: null }) });
  assert.deepEqual(report.open, []);
  assert.deepEqual(report.notes, [
    'DATA-002 checks nothing: the database contract names no tables.',
    'PROJECT-101 checks nothing: the UI spec has no approved color tokens.',
  ]);
}
const css = memoryFiles({ 'src/a.css': '--brand: #abc;' });
assert.deepEqual(evaluateRules(rules.slice(1), css, { facts: () => facts }).notes, []);
assert.deepEqual(run('--brand: #abc; --brand: #1d4ed8; --fg: rgb(0 0 0);'), []);
assert.deepEqual(run('--brand: #f00; --accent: #fff;'), [
  '--brand is #ff0000, but the approved value is #1d4ed8 or #aabbcc',
  '--accent is not an approved design token',
]);
for (const ext of ['css', 'less', 'scss', 'html', 'vue', 'svelte']) {
  assert.deepEqual(run('/* #aaa */ <!-- #888 --> #1d4ed8', ext), ['uses #1d4ed8; that is the token --brand']);
}
assert.deepEqual(run('#abc; // #abc\n"#123456"; `#abc`', 'js'), [
  'uses #123456, which is not an approved design token', 'uses #aabbcc; that is the token --brand',
]);
for (const text of ['&#123;', 'page#abc', '#faq', 'rgb(var(--x) 0 0)', '#12345']) assert.deepEqual(run(text), []);
for (const text of ['#abcd', '#abcdefff', 'rgb', 'rgba', 'hsl', 'hsla', 'hwb', 'lab', 'lch', 'oklab', 'oklch']) {
  assert.equal(run(text.startsWith('#') ? text : text + '(1 2 3)').length, 1, text);
}
