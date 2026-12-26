import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { matchesTarget } from '../src/modules/state/index.ts';
import { checkModuleMap, loadModuleMap, moduleOf, overlaps } from '../src/core/rules/engine.ts';
import { isEntry } from '../src/core/rules/module-map.ts';

const valid = () => ({
  version: 1,
  layout: 'modular-monolith',
  modules: {
    models: { owns: ['src/models/**'], mayImport: [], exports: ['User'] },
    app: { owns: ['src/app/**'], except: ['src/app/legacy/**'], entry: ['src/app/index.ts'], mayImport: ['models'] },
    legacy: { owns: ['src/app/legacy/**'], mayImport: '*' },
  },
  packages: { pg: ['models'] },
});

const messagesOf = (map) => checkModuleMap(map).map((problem) => problem.path);

// A valid map has no problems
assert.deepEqual(checkModuleMap(valid()), []);

// Each refusal names its path
const broken = (edit) => {
  const map = valid();
  edit(map);
  return messagesOf(map);
};
assert.deepEqual(broken((m) => { m.version = 2; }), ['moduleMap.version']);
assert.deepEqual(broken((m) => { m.layout = 'flat'; }), ['moduleMap.layout']);
assert.deepEqual(broken((m) => { m.modules = {}; delete m.packages; }), ['moduleMap.modules']);
assert.deepEqual(broken((m) => { m.modules['bad name'] = { owns: ['x/**'], mayImport: [] }; }), [
  'moduleMap.modules.bad name',
]);
assert.deepEqual(broken((m) => { m.modules.models.owns = []; }), ['moduleMap.modules.models.owns']);
assert.deepEqual(broken((m) => { m.modules.models.owns = ['/etc/**']; }), [
  'moduleMap.modules.models.owns[0]',
]);
assert.deepEqual(broken((m) => { m.modules.models.owns = ['../x/**']; }), [
  'moduleMap.modules.models.owns[0]',
]);
// Absolute paths are refused however their slashes are written
const absolute = ['\\\\server\\share', '\\etc', 'C:\\x', 'C:x', '//server/share'];
for (const bad of absolute) {
  assert.deepEqual(broken((m) => { m.modules.models.owns = [bad]; }), [
    'moduleMap.modules.models.owns[0]',
  ], bad);
  assert.deepEqual(broken((m) => { m.modules.app.except = [bad]; }), [
    'moduleMap.modules.app.except[0]',
  ], bad);
  assert.deepEqual(broken((m) => { m.modules.app.entry = [bad]; }), [
    'moduleMap.modules.app.entry[0]',
  ], bad);
}
// A relative path written with backslashes is allowed and owns the same files
const backslash = valid();
backslash.modules.models.owns = ['src\\models\\**'];
assert.deepEqual(checkModuleMap(backslash), []);
assert.equal(moduleOf(backslash, 'src/models/user.ts'), 'models');
assert.deepEqual(broken((m) => { m.modules.app.mayImport = ['nope']; }), [
  'moduleMap.modules.app.mayImport[0]',
]);
assert.deepEqual(broken((m) => { m.packages = { pg: ['nope'] }; }), ['moduleMap.packages.pg[0]']);
assert.deepEqual(broken((m) => { m.modules.app.entry = ['src/models/user.ts']; }), [
  'moduleMap.modules.app.entry[0]',
]);
assert.deepEqual(broken((m) => { m.modules.models.typo = true; }), [
  'moduleMap.modules.models.typo',
]);
assert.deepEqual(broken((m) => { m.extra = 1; }), ['moduleMap.extra']);
assert.deepEqual(broken((m) => { m.modules.models.exports = ['not a name']; }), [
  'moduleMap.modules.models.exports[0]',
]);
const many = Object.fromEntries(
  Array.from({ length: 201 }, (_, i) => [`m${i}`, { owns: [`pkg${i}/**`], mayImport: [] }]),
);
assert.deepEqual(messagesOf({ version: 1, layout: 'monorepo', modules: many }), ['moduleMap.modules']);

// Ownership honours except
const map = valid();
assert.equal(moduleOf(map, 'src/models/user.ts'), 'models');
assert.equal(moduleOf(map, './src/app/page.ts'), 'app');
assert.equal(moduleOf(map, 'src/app/legacy/old.ts'), 'legacy');
assert.equal(moduleOf(map, 'docs/readme.md'), null);

// Overlaps are reported only for the files given
const clash = valid();
clash.modules.other = { owns: ['src/models/**'], mayImport: [] };
assert.deepEqual(overlaps(clash, ['src/models/user.ts', 'src/app/page.ts']), [
  { file: 'src/models/user.ts', modules: ['models', 'other'] },
]);
assert.deepEqual(overlaps(clash, ['src/app/page.ts']), []);

// Globs: ** crosses folders, * does not
assert.equal(matchesTarget('src/core/a/b.ts', 'src/core/**'), true);
assert.equal(matchesTarget('src/x.ts', 'src/**/x.ts'), true);
assert.equal(matchesTarget('src/a/x.ts', 'src/**/x.ts'), true);
assert.equal(matchesTarget('src/a/b.ts', 'src/*.ts'), false);
assert.equal(matchesTarget('src/a.ts', 'src/*.ts'), true);

// Entries: a plain path is exact, and a glob matches every file it names
assert.equal(isEntry(['src/db/index.ts'], './src/db/index.ts'), true);
assert.equal(isEntry(['src/db/public/*.ts'], 'src/db/public/index.ts'), true);
assert.equal(isEntry(['src/db/public/*.ts'], 'src/db/public/deep/x.ts'), false);
assert.equal(isEntry(['src/db/public/*.ts'], 'src/db/pool.ts'), false);

// loadModuleMap: null without the file, the parsed map with it, a clear error when invalid
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'nativ-module-map-'));
fs.mkdirSync(path.join(root, '.ai'));
assert.equal(loadModuleMap(root), null);
fs.writeFileSync(path.join(root, '.ai', 'module_map.json'), JSON.stringify(valid()));
assert.deepEqual(loadModuleMap(root), valid());
fs.writeFileSync(path.join(root, '.ai', 'module_map.json'), '{"version": 1, "layout": "flat"}');
assert.throws(() => loadModuleMap(root), /moduleMap\.layout/);
fs.writeFileSync(path.join(root, '.ai', 'module_map.json'), '{not json');
assert.throws(() => loadModuleMap(root), /not valid JSON/);
fs.rmSync(root, { recursive: true, force: true });

console.log('module map format: ok');
