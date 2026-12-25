import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createGraph, targetLabel } from '../dist/core/rules/import-graph.js';
import { diskFiles, isScript, memoryFiles } from '../dist/core/rules/rule-files.js';

const graph = createGraph(memoryFiles({
  'src/x.ts': '',
  'src/view.tsx': '',
  'src/m.mts': '',
  'src/index.ts': '',
  'index.js': '',
  'src/sub/index.js': '',
  'src/x.svg': '',
  'src/x.json': '',
  'src/lib/x.ts': '',
  'src/types.d.ts': '',
  'tsconfig.json': '{"references":[{"path":"./tsconfig.app.json"}]}',
  'tsconfig.app.json': '{"extends":["./cfg/base.json","./extra"]}',
  'cfg/base.json': '{"extends":"./inner"}',
  'cfg/inner.json': '{"compilerOptions":{"baseUrl":"../src"}}',
  'extra.json': `{ // configuration
    "compilerOptions":{"paths":{
      "@/*":["*"], "@/long/*":["lib/*",], "dep":["../node_modules/pg/lib/x"], "odd":["a,}"],
    },},
  }`,
  'src/sub/jsconfig.json': '{"compilerOptions":{"paths":{"@/*":["local/*"]}}}',
  'package.json': JSON.stringify({ imports: {
    '#x': './src/x', '#lib/*': './src/lib/*', '#db': 'pg', '#m': { import: './src/m' },
  } }),
}));

for (const [spec, expected] of Object.entries({
  './x.js': 'src/x.ts', './view.jsx': 'src/view.tsx', './m.mjs': 'src/m.mts',
  './x': 'src/x.ts', './sub': 'src/sub/index.js', '.': 'src/index.ts', '..': 'index.js',
  './generated/db': 'src/generated/db', './x.svg?raw': 'src/x.svg', './x.json': 'src/x.json',
  './types': 'src/types.d.ts', '@/x': 'src/x.ts', '@/long/x': 'src/lib/x.ts', x: 'src/x.ts',
  odd: 'src/a,}', '#x': 'src/x.ts', '#lib/x': 'src/lib/x.ts', '#m': 'src/m.mts',
})) {
  assert.deepEqual(graph.resolve('src/main.ts', spec), { kind: 'file', path: expected }, spec);
}
assert.equal(targetLabel(graph.resolve('src/sub/main.ts', '@/x')), 'src/sub/local/x');
for (const [spec, name] of Object.entries({
  fs: 'node:fs', 'node:fs': 'node:fs', 'pg/lib/x': 'pg/lib/x', '@scope/a/b': '@scope/a/b',
  pg: 'pg', dep: 'pg/lib/x', '#db': 'pg',
})) {
  assert.deepEqual(graph.resolve('src/main.ts', spec), { kind: 'package', name }, spec);
}

const wildcard = createGraph(memoryFiles({
  'tsconfig.json': '{"compilerOptions":{"paths":{"*":["./src/*"],"@/*":["./src/*"]}}}',
  'main.ts': "import 'pg';",
  'src/local.ts': '',
}));
assert.deepEqual(wildcard.refs('main.ts')[0].target, { kind: 'package', name: 'pg' });
assert.deepEqual(wildcard.resolve('main.ts', 'local'), { kind: 'file', path: 'src/local.ts' });
assert.deepEqual(wildcard.resolve('main.ts', '@/generated/db'), { kind: 'file', path: 'src/generated/db' });

const configs = createGraph(memoryFiles({
  'tsconfig.json': '{"extends":"./base","compilerOptions":{"paths":{"new":["x"]}}}',
  'base.json': '{"extends":"./tsconfig","compilerOptions":{"paths":{"old":["y"]}}}',
  'bad/tsconfig.json': '{',
}));
assert.equal(configs.resolve('bad/a.ts', 'old').kind, 'package');
assert.equal(configs.resolve('a.ts', 'new').path, 'x');

const modules = createGraph(memoryFiles({
  'a.ts': "export * from './b'; export { Pool as P } from './b';",
  'b.ts': "export * from './a'; export { Pool } from 'pg'; export type { Row } from 'pg';",
  'local.ts': "import db from 'pg'; export { db }; export default db;",
  'own.ts': "export const Pool = 0; export * from 'pg';",
  'mix.ts': "export * from 'pg'; export * from './own';",
  'all.ts': "export * from 'pg';",
  'ns.ts': "export * as db from './b';",
}));
const trace = (file, name) => modules.trace(file, name, (target) => targetLabel(target) === 'pg');
assert.deepEqual(trace('a.ts', 'P'), {
  path: ['a.ts', 'b.ts', 'pg'], target: { kind: 'package', name: 'pg' }, typeOnly: false,
});
assert.deepEqual(trace('a.ts', 'Pool').path, ['a.ts', 'b.ts', 'pg']);
assert.equal(trace('a.ts', 'Row').typeOnly, true);
assert.equal(trace('a.ts', 'missing'), null);
assert.equal(trace('own.ts', 'Pool'), null);
assert.equal(trace('mix.ts', 'Pool'), null);
assert.equal(trace('all.ts', 'default'), null);
assert.deepEqual(trace('all.ts', 'Pool').path, ['all.ts', 'pg']);
assert.deepEqual(trace('local.ts', 'db').path, ['local.ts', 'pg']);
assert.deepEqual(trace('local.ts', 'default').path, ['local.ts', 'pg']);
assert.deepEqual(trace('ns.ts', 'db').path, ['ns.ts', 'b.ts', 'pg']);
assert.deepEqual(trace('a.ts', '*').path, ['a.ts', 'b.ts', 'pg']);

const barrels = Array.from({ length: 4000 }, (_, i) => `barrel${i}.ts`);
const chain = Object.fromEntries(barrels.map((file, i) => {
  const next = barrels[i + 1];
  const spec = next ? './' + next : 'pg';
  return [file, `export * from '${spec}';`];
}));
const deep = createGraph(memoryFiles(chain));
assert.deepEqual(deep.trace(barrels[0], 'Pool', (target) => targetLabel(target) === 'pg'), {
  path: [...barrels, 'pg'], target: { kind: 'package', name: 'pg' }, typeOnly: false,
});

for (const file of ['x.vue', 'x.svelte']) {
  const component = createGraph(memoryFiles({
    [file]: "import 'outside'\n<script lang='ts'>\nimport 'fs';</script>\n<script>import 'pg';</script>",
  }));
  assert.deepEqual(component.refs(file).map((ref) => [ref.line, targetLabel(ref.target)]), [
    [3, 'node:fs'], [4, 'pg'],
  ]);
}
for (const suffix of ['ts', 'mts', 'cts']) assert.equal(isScript('x.d.' + suffix), false);
const large = memoryFiles({ 'big.ts': 'x'.repeat(524289) });
assert.equal(large.read('big.ts'), null);
assert.ok(large.tooLarge.has('big.ts'));

const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'rules-graph-'));
try {
  const root = path.join(temp, 'project');
  fs.mkdirSync(root);
  const git = (...args) => execFileSync('git', args, { cwd: root });
  fs.writeFileSync(path.join(root, 'old.ts'), '');
  assert.ok(diskFiles(root).has('old.ts'));
  git('init', '-q');
  git('add', 'old.ts');
  fs.unlinkSync(path.join(root, 'old.ts'));
  fs.writeFileSync(path.join(root, '.gitignore'), 'ignored.ts\n');
  fs.writeFileSync(path.join(root, 'ignored.ts'), '');
  fs.writeFileSync(path.join(root, 'new.ts'), 'hello');
  fs.writeFileSync(path.join(temp, 'outside.ts'), 'outside');
  fs.writeFileSync(path.join(root, '.env.example'), 'fixture');
  if (process.platform !== 'win32') {
    fs.symlinkSync('../outside.ts', path.join(root, 'escape.ts'));
    fs.symlinkSync('.env.example', path.join(root, 'protected.ts'));
  }
  const disk = diskFiles(root);
  assert.ok(disk.list.includes('new.ts'));
  assert.ok(!disk.list.includes('ignored.ts'));
  assert.equal(disk.read('new.ts'), 'hello');
  for (const file of ['old.ts', '.env', '.env.example', 'escape.ts', 'protected.ts', '../outside.ts', root]) {
    assert.equal(disk.read(file), null, file);
  }
} finally {
  fs.rmSync(temp, { recursive: true, force: true });
}
