import assert from 'node:assert/strict';
import { parseRules } from '../dist/core/rules/rule-config.js';
import { memoryFiles } from '../dist/core/rules/rule-files.js';
import { evaluateRules } from '../dist/core/rules/run-rules.js';
import { tokenize } from '../dist/core/rules/js-tokens.js';
import { sqlIn, tablesIn } from '../dist/core/rules/sql-text.js';

const common = { files: ['src/**'], reason: 'Keep failures visible.', fix: 'Handle errors.' };
const data = { ...common, except: ['src/models/'], reason: 'Keep data access local.', fix: 'Use models.' };
const rules = parseRules([
  { ...common, id: 'PROJECT-001', check: 'code', forbid: ['.catch(() => [])', 'log("hidden")'] },
  { ...data, id: 'DATA-001', check: 'code', forbid: ['db.connect('] },
  { ...data, id: 'DATA-002', check: 'raw-sql' },
]);
function run(text, file = 'src/a.ts', entries = []) {
  return evaluateRules(rules, memoryFiles({ [file]: text }), { entries, facts: () => assert.fail() });
}
const db = 'db.connect("SELECT id FROM users")';
assert.equal(run(db, 'src/models/a.ts').open.length, 0);
assert.deepEqual(run(db).open.map((hit) => hit.message), ['uses db.connect(', 'holds raw SQL: SELECT id FROM users']);
assert.equal(run('/* db.connect( */ "db.connect("; log(hidden)').open.length, 0);
assert.equal(run('log(\'hidden\')').open.length, 1);
for (const ext of ['vue', 'svelte']) {
  const result = run('db.connect()<script>\np.  catch(/* x */\n()=>[ ])</script>', 'src/a.' + ext);
  assert.deepEqual(result.open.map(({ line, text, message }) => [line, text, message]),
    [[2, 'p. catch(/* x */', 'uses .catch(() => [])']]);
}
assert.equal(run(db, 'src/a.css').open.length, 0);
for (const code of ['p.catch(() => [])', '`SELECT id\nFROM users`']) {
  const [first] = run(code + ';').open;
  const entries = [{ ...first, rule: first.rule.id, at: '2026-01-01' }];
  const moved = run('\n' + code + ';\n' + code, first.file, entries);
  assert.equal(moved.matched.length, 1);
  assert.equal(moved.open.length, 1);
  assert.equal(moved.matched[0].hit.line, 2);
  assert.equal(moved.open[0].line, 2 + code.split('\n').length);
}
const [long] = run('"SELECT id FROM users ' + 'x'.repeat(210) + '"').open;
assert.equal(long.text.length, 200);
assert.equal(long.what, long.text);
assert.equal(long.message, 'holds raw SQL: ' + long.text.slice(0, 60));
const detects = (sql) => sqlIn(tokenize(JSON.stringify(sql))).length;
for (const sql of [
  'SELECT * FROM x', 'INSERT INTO x', 'UPDATE x SET', 'DELETE FROM x', 'CREATE TABLE x',
  'ALTER TABLE x', 'DROP TABLE x', 'TRUNCATE x', 'WITH x AS (',
  'select a, b, sum(c) from t', 'select * from t', 'insert into x (', 'insert into x values',
  'insert into x select', 'update x set y = 1', 'delete from x where a', 'delete from x;',
]) assert.equal(detects(sql), 1, sql);
for (const prose of [
  'Select a file from your computer', 'select a file from your computer', 'Select id from users',
  'insert into page', 'update x set up', 'delete from here',
]) assert.equal(detects(prose), 0, prose);
assert.deepEqual(tablesIn('SELECT * FROM "public"."Foo" f, bar JOIN baz'), ['foo', 'bar', 'baz']);
assert.deepEqual(tablesIn('DROP TABLE IF EXISTS t; INSERT INTO a(x); UPDATE b SET x=2'), ['t', 'a', 'b']);
assert.deepEqual(tablesIn('WITH tmp AS (SELECT * FROM x) SELECT * FROM tmp'), ['x']);
assert.deepEqual(tablesIn('SELECT * FROM (SELECT * FROM t) a'), ['t']);
for (const target of ['generate_series(1,2)', '${}', '$1', '?', ':name']) {
  assert.deepEqual(tablesIn('SELECT * FROM ' + target), []);
}
for (const part of ["'FROM fake'", 'EXTRACT(YEAR FROM x)', "TRIM(BOTH ' ' FROM x)", 'a IS DISTINCT FROM x']) {
  assert.deepEqual(tablesIn('SELECT ' + part + ' FROM real'), ['real']);
}
const masked = run('db.connect("UPDATE users SET token = \'sample_value\'")').open;
assert.equal(masked.length, 2);
for (const { message, text, what } of masked) {
  assert.doesNotMatch([message, text, what].join(' '), /sample_value/);
}
