// Rules reader: tokens, imports, exports, re-exports and the traps that must not count.
import assert from 'node:assert/strict';
import { tokenize } from '../dist/core/rules/js-tokens.js';
import { readModule } from '../dist/core/rules/module-refs.js';

console.log('--- Rules reader ---');

let passed = 0;
function check(name, fn) {
  fn();
  passed += 1;
  console.log(`  ok ${name}`);
}

const specs = (text) => readModule(text).refs.map((r) => r.spec);
const first = (text) => readModule(text).refs[0];
const exportsOf = (text) => readModule(text).exports;
const fromOf = (text, name) => exportsOf(text).from.get(name);

check('tokenize basics', () => {
  const t = tokenize('#!/usr/bin/env node\nconst a = `x${b}y`;');
  assert.equal(t[0].text, 'const');
  assert.equal(t[0].line, 2);
  const tpl = t.find((x) => x.kind === 'template');
  assert.equal(tpl.text, 'x${}y');
  assert.ok(t.some((x) => x.kind === 'word' && x.text === 'b'));
  assert.equal(tokenize('#priv').length, 1);
  assert.equal(tokenize('héllo_$1')[0].text, 'héllo_$1');
});

check('unclosed template is one backtick and reading goes on', () => {
  const t = tokenize('a = `oops\nrequire("x")');
  assert.ok(t.some((x) => x.kind === 'punct' && x.text === '`'));
  assert.deepEqual(specs('a = `oops\nrequire("x")'), ['x']);
});

check('escaped newline continues a string, a bare newline does not', () => {
  const t = tokenize("a = 'x\\\ny'; b");
  assert.equal(t.find((x) => x.kind === 'string').text, 'x\\\ny');
  assert.equal(t.at(-1).line, 2);
  const lone = tokenize("it's\nfoo");
  assert.ok(lone.some((x) => x.text === "'" && x.kind === 'punct'));
  assert.ok(lone.some((x) => x.text === 'foo'));
});

// Imports.
check('import side effect', () => {
  const r = first("import 'x';");
  assert.deepEqual([r.spec, r.names, r.via, r.typeOnly], ['x', [], 'import', false]);
});
check('import default', () => assert.deepEqual(first("import a from 'x'").names, ['default']));
check('import namespace', () => assert.deepEqual(first("import * as a from 'x'").names, ['*']));
check('import named with as', () => {
  assert.deepEqual(first("import { a, b as c } from 'x'").names, ['a', 'b']);
});
check('import default plus named', () => {
  assert.deepEqual(first("import d, { a } from 'x'").names, ['default', 'a']);
});
check('import default plus namespace', () => {
  assert.deepEqual(first("import d, * as ns from 'x'").names, ['default', '*']);
});
check('import string names', () => {
  assert.deepEqual(first("import { 'a-b' as x } from 'x'").names, ['a-b']);
});
check('import type', () => {
  const r = first("import type { A } from 'x'");
  assert.equal(r.typeOnly, true);
  assert.deepEqual(r.names, ['A']);
  assert.equal(first("import type D from 'x'").typeOnly, true);
  assert.equal(first("import type * as N from 'x'").typeOnly, true);
});
check('inline type names', () => {
  assert.equal(first("import { type A, type B } from 'x'").typeOnly, true);
  assert.equal(first("import { type A, b } from 'x'").typeOnly, false);
  assert.deepEqual(first("import { type A as Z } from 'x'").names, ['A']);
});
check('default import called type', () => {
  const r = first("import type from './x'");
  assert.equal(r.typeOnly, false);
  assert.deepEqual(r.names, ['default']);
  const r2 = first("import type, { a } from './x'");
  assert.equal(r2.typeOnly, false);
  assert.deepEqual(r2.names, ['default', 'a']);
});
check('import with attributes', () => {
  const r = first("import data from './d.json' with { type: 'json' };\nimport 'y';");
  assert.equal(r.spec, './d.json');
  assert.deepEqual(specs("import data from './d.json' with { type: 'json' };\nimport 'y';"), [
    './d.json',
    'y',
  ]);
});
check('import equals require', () => {
  const r = first("import x = require('y')");
  assert.deepEqual([r.spec, r.names, r.via], ['y', ['*'], 'require']);
  assert.equal(specs("import x = require('y')").length, 1);
});

// Exports.
check('export star', () => {
  const m = readModule("export * from 'x';");
  assert.deepEqual(m.exports.stars, [{ spec: 'x', typeOnly: false }]);
  assert.deepEqual([m.refs[0].via, m.refs[0].names], ['export', ['*']]);
});
check('export star as ns', () => {
  assert.deepEqual(fromOf("export * as ns from 'x'", 'ns'), {
    spec: 'x',
    name: '*',
    typeOnly: false,
  });
});
check('export list from', () => {
  const src = "export { a, b as c, default as d } from 'x'";
  assert.deepEqual(fromOf(src, 'c'), { spec: 'x', name: 'b', typeOnly: false });
  assert.deepEqual(fromOf(src, 'd'), { spec: 'x', name: 'default', typeOnly: false });
  assert.deepEqual(first(src).names, ['a', 'b', 'default']);
});
check('export type forms', () => {
  assert.equal(fromOf("export type { A } from 'x'", 'A').typeOnly, true);
  assert.deepEqual(exportsOf("export type * from 'x'").stars, [{ spec: 'x', typeOnly: true }]);
  assert.equal(first("export type { A } from 'x'").typeOnly, true);
});
check('export of an imported name, import first or later', () => {
  const early = "import { a as z } from 'x';\nexport { z as b };";
  assert.deepEqual(fromOf(early, 'b'), { spec: 'x', name: 'a', typeOnly: false });
  const late = "export { z as b };\nimport { a as z } from 'x';";
  assert.deepEqual(fromOf(late, 'b'), { spec: 'x', name: 'a', typeOnly: false });
  assert.equal(specs(early).length, 1);
});
check('export of a local name is own', () => {
  const e = exportsOf('const a = 1;\nexport { a, a as b };');
  assert.deepEqual([...e.own].sort(), ['a', 'b']);
  assert.equal(e.from.size, 0);
});
check('export default of an imported name', () => {
  assert.deepEqual(fromOf("import pg from 'pg';\nexport default pg;", 'default'), {
    spec: 'pg',
    name: 'default',
    typeOnly: false,
  });
  assert.equal(fromOf("import pg from 'pg'\nexport default pg\nfoo()", 'default').spec, 'pg');
});
check('export default of something else', () => {
  for (const src of ['export default 1;', 'export default class A {}', 'export default function () {}']) {
    assert.ok(exportsOf(src).own.has('default'), src);
  }
  assert.ok(exportsOf('const a = 1; export default a;').own.has('default'));
  assert.ok(exportsOf('export default a + 1;').own.has('default'));
});
check('export declarations', () => {
  const cases = [
    ['export declare const a: number;', ['a']],
    ['export abstract class A {}', ['A']],
    ['export async function f() {}', ['f']],
    ['export const a = 1;', ['a']],
    ['export let b = 1;', ['b']],
    ['export var c = 1;', ['c']],
    ['export function g() {}', ['g']],
    ['export function* h() {}', ['h']],
    ['export class C {}', ['C']],
    ['export interface I {}', ['I']],
    ['export type T = string;', ['T']],
    ['export enum E { A }', ['E']],
    ['export const enum CE { A }', ['CE']],
    ['export namespace N {}', ['N']],
    ['export declare function d(): void;', ['d']],
    ['export const { a, b: c, d = 1, ...rest } = obj;', ['a', 'c', 'd', 'rest']],
    ['export const [x, , y = 2, ...z] = arr;', ['x', 'y', 'z']],
    ['export const { p: { q }, r: [s] } = obj;', ['q', 's']],
    ['export const m = 1, n = 2;', ['m', 'n']],
  ];
  for (const [src, want] of cases) {
    assert.deepEqual([...exportsOf(src).own].sort(), [...want].sort(), src);
  }
});
check('export const initializer is still read for require', () => {
  assert.deepEqual(specs("export const a = require('x');"), ['x']);
});
check('export wins when the same name is own and from', () => {
  const e = exportsOf("export { a } from 'x';\nexport const a = 1;");
  assert.ok(e.own.has('a'));
  assert.equal(e.from.has('a'), false);
});

// Calls.
check('dynamic import and require', () => {
  const src = "const a = import('x');\nconst b = import('y', { with: {} });\nrequire(`z`);\nfoo(() => require('w'));";
  const refs = readModule(src).refs;
  assert.deepEqual(refs.map((r) => [r.spec, r.via]), [
    ['x', 'dynamic'],
    ['y', 'dynamic'],
    ['z', 'require'],
    ['w', 'require'],
  ]);
  assert.deepEqual(specs('require(`a${b}`)'), []);
  assert.deepEqual(specs('require(name)'), []);
});
check('statement skipped when broken', () => {
  assert.deepEqual(specs("import { a from 'x';\nimport 'ok';"), ['ok']);
  assert.deepEqual(specs("import a from;\nrequire('ok');"), ['ok']);
  assert.deepEqual(specs('export * from;\nimport("q")'), ['q']);
});

// Traps.
check('import-like text in comments, strings, templates and regexes', () => {
  assert.deepEqual(specs("// import a from 'x'\n"), []);
  assert.deepEqual(specs("/* import a from 'x'\nrequire('y') */"), []);
  assert.deepEqual(specs('const s = "import a from \'x\'";'), []);
  assert.deepEqual(specs("const s = 'require(\"x\")';"), []);
  assert.deepEqual(specs("const s = `import a from 'x'\nrequire('y')`;"), []);
  assert.deepEqual(specs("const r = /import a from 'x'/;"), []);
  assert.deepEqual(specs("const r = /require\\('x'\\)/;"), []);
  assert.deepEqual(specs("const s = `a ${require('real')} b`;"), ['real']);
});
check('JSX text', () => {
  assert.deepEqual(specs("<p>Don't import this</p>\nimport('./x');"), ['./x']);
  const component = "function C() {\n  return (\n    <a>import { a } from 'pg'</a>\n  );\n}\n";
  assert.deepEqual(specs(component), []);
  assert.deepEqual(specs("const a = <br />;\nrequire('one');"), ['one']);
  assert.deepEqual(specs("const a = <div></div>;\nrequire('two');"), ['two']);
  assert.deepEqual(specs("const a = ({x}) => <b {x} />;\nrequire('three');"), ['three']);
});
check('regex versus division', () => {
  assert.deepEqual(specs("const a = b / c / d;\nrequire('one');"), ['one']);
  assert.deepEqual(specs("/['\"]/.test(s);\nrequire('two');"), ['two']);
  assert.deepEqual(specs("const f = x => /re'/;\nrequire('three');"), ['three']);
  assert.deepEqual(specs("function f() { return /re\"/; }\nrequire('four');"), ['four']);
  assert.deepEqual(specs("if (x) /'/.test(y)\nrequire('five');"), ['five']);
  assert.equal(tokenize('a / b / c').filter((x) => x.kind === 'regex').length, 0);
  assert.equal(tokenize('x => /re/').filter((x) => x.kind === 'regex').length, 1);
  assert.equal(tokenize('return /re/g').filter((x) => x.kind === 'regex').length, 1);
});
check('members and keys are not references', () => {
  assert.deepEqual(specs("foo.import('x');"), []);
  assert.deepEqual(specs("foo.require('x');"), []);
  assert.deepEqual(specs('const u = import.meta.url;'), []);
  assert.deepEqual(specs('const o = { import: 1, export: 2 };'), []);
  assert.deepEqual(specs('const o = {\nimport: 1,\nexport: 2,\n};\nrequire("real")'), ['real']);
  assert.deepEqual(specs('class A { require(name) { return name; } }'), []);
  assert.deepEqual(specs("const a = [...require('x')];"), ['x']);
});
check('line numbers', () => {
  assert.equal(first("\n\nimport {\n  a,\n  b,\n} from 'x';").line, 3);
  const crlf = "// a\r\n// b\r\nimport a from 'x';\r\n\r\nrequire('y');\r\n";
  assert.deepEqual(readModule(crlf).refs.map((r) => r.line), [3, 5]);
  const tpl = "const s = `a\r\nb`;\r\nrequire('y');";
  assert.equal(first(tpl).line, 3);
});
check('text ignores the quote style and spacing', () => {
  const a = first("import {a} from 'x'");
  const b = first('import { a } from "x"');
  assert.equal(a.text, b.text);
});

check('1 MB of source tokenizes quickly', () => {
  const line = "import { a } from 'x'; const s = `t${a}`; // note\nconst r = a / 2 / 3; /* c */\n";
  const text = line.repeat(Math.ceil(1_000_000 / line.length));
  const started = Date.now();
  const refs = readModule(text).refs;
  const took = Date.now() - started;
  assert.ok(refs.length > 1000);
  assert.ok(took < 2000, `took ${took} ms`);
});

check('nested unclosed templates read in linear time', () => {
  const started = Date.now();
  tokenize('`${'.repeat(2000));
  const took = Date.now() - started;
  assert.ok(took < 1000, `took ${took} ms`);
});
check('an unclosed comment is a slash, a closed one still hides its text', () => {
  const text = "<p>Allow /api/* here</p>\nexport { Pool } from 'pg';";
  assert.deepEqual(specs(text), ['pg']);
  assert.deepEqual(specs("/* a\nb */ require('x')"), ['x']);
  assert.deepEqual(specs("/* require('y') */ require('x')"), ['x']);
});
check('import types are type only, real imports are not', () => {
  const typeOf = (text) => first(text).typeOnly;
  assert.equal(typeOf("type T = typeof import('x');"), true);
  assert.equal(typeOf("type T = import('x').Name;"), true);
  assert.equal(typeOf("import('x').then((m) => m);"), false);
  assert.equal(typeOf("import('x').catch(f);"), false);
  assert.equal(typeOf("import('x').finally(f);"), false);
  assert.equal(typeOf("const m = await import('x');"), false);
  assert.equal(typeOf("const n = (await import('x')).name;"), false);
});

console.log(`rules-reader: ${passed} checks passed`);
