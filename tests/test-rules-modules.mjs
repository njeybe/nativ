import { testHome } from './helpers/test-home.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { loadBaseline, saveBaseline } from '../dist/core/rules/rule-baseline.js';
import { parseRules } from '../dist/core/rules/rule-config.js';
import { acceptFindings, runProjectRules, toFinding } from '../dist/core/rules/run-rules.js';

const base = { files: ['src/'], reason: 'Modules keep their boundaries.', fix: 'Import through the entry.' };
const MODULES = { ...base, id: 'PROJECT-MOD-001', check: 'modules', mode: 'block' };
const EXPORTS = { ...base, id: 'PROJECT-MOD-002', check: 'exports', mode: 'warn' };

const monolithMap = {
  version: 1,
  layout: 'modular-monolith',
  modules: {
    models: { owns: ['src/models/**'], mayImport: [], entry: ['src/models/index.ts'], exports: ['User'] },
    db: {
      owns: ['src/db/**'],
      mayImport: ['models'],
      entry: ['src/db/index.ts'],
      exports: ['createPool', 'retired'],
    },
    services: { owns: ['src/services/**'], mayImport: ['db', 'models'] },
  },
  packages: { pg: ['db'] },
};

const passingMonolith = {
  'src/models/index.ts': "export * from './user';\n",
  'src/models/user.ts': 'export class User {}\n',
  'src/db/index.ts': "export { createPool } from './pool';\n",
  'src/db/pool.ts': 'export function createPool() { return 1; }\n',
  'src/services/helpers.ts': 'export const helper = 1;\n',
  'src/services/order.ts': [
    "import { User } from '../models';",
    "import { createPool } from '../db';",
    "import { helper } from './helpers';",
    'export const pool = [User, createPool, helper];',
    '',
  ].join('\n'),
};

const failingMonolith = {
  'src/models/index.ts': "export * from './user';\n",
  'src/models/user.ts': 'export class User {}\nexport class Hidden {}\n',
  'src/models/bad.ts': "import { createPool } from '../db';\n",
  'src/db/index.ts': "export { createPool, poolStats } from './pool';\n",
  'src/db/pool.ts': 'export function createPool() { return 1; }\nexport function poolStats() { return 2; }\n',
  'src/services/order.ts': [
    "import { User } from '../models';",
    "import { poolStats } from '../db/pool';",
    "import { Client } from 'pg';",
    '',
  ].join('\n'),
  'src/orphan.ts': 'export const orphan = 1;\n',
};

const monorepoMap = {
  version: 1,
  layout: 'monorepo',
  modules: {
    db: { owns: ['packages/db/**'], mayImport: [], entry: ['packages/db/src/index.ts'], exports: ['createPool'] },
    api: { owns: ['packages/api/**'], mayImport: ['db'], entry: ['packages/api/src/index.ts'] },
    web: { owns: ['packages/web/**'], mayImport: [] },
  },
  packages: { pg: ['db'] },
};

const workspace = (name) => JSON.stringify({ name });
const monorepoRules = [
  { ...MODULES, files: ['packages/'] },
  { ...EXPORTS, files: ['packages/'] },
];

const passingMonorepo = {
  'packages/db/package.json': workspace('@acme/db'),
  'packages/db/src/index.ts': "export { createPool } from './pool';\n",
  'packages/db/src/pool.ts': 'export function createPool() { return 1; }\n',
  'packages/api/package.json': workspace('@acme/api'),
  'packages/api/src/index.ts': "import { createPool } from '@acme/db';\nexport const pool = createPool;\n",
  'packages/web/package.json': workspace('@acme/web'),
  'packages/web/src/index.ts': 'export const page = 1;\n',
};

const failingMonorepo = {
  ...passingMonorepo,
  'packages/db/src/index.ts': "export { createPool, poolStats } from './pool';\n",
  'packages/db/src/pool.ts': 'export function createPool() { return 1; }\nexport function poolStats() {}\n',
  'packages/api/src/deep.ts': "import { createPool } from '@acme/db/src/pool';\nexport const d = createPool;\n",
  'packages/api/src/pg.ts': "import { Pool } from 'pg';\nexport const p = Pool;\n",
  'packages/api/src/web.ts': "import { page } from '@acme/web';\nexport const w = page;\n",
  'packages/extra/x.ts': 'export const x = 1;\n',
};

function project(name, { files, map, rules = [MODULES, EXPORTS] }) {
  const root = fs.mkdtempSync(path.join(testHome, name));
  for (const [file, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.writeFileSync(path.join(root, file), text);
  }
  fs.mkdirSync(path.join(root, '.ai'), { recursive: true });
  fs.mkdirSync(path.join(root, '.nativ'), { recursive: true });
  if (map) fs.writeFileSync(path.join(root, '.ai/module_map.json'), JSON.stringify(map));
  fs.writeFileSync(path.join(root, '.nativ/config.json'), JSON.stringify({ rules }));
  return root;
}

const lines = (report) => report.open.map((hit) => `${hit.file}:${hit.line} ${hit.message}`).sort();

// Config parsing: both checks refuse forbid, allow and allowTypeImports
for (const key of ['forbid', 'allow', 'allowTypeImports']) {
  for (const check of ['modules', 'exports']) {
    const value = key === 'allowTypeImports' ? true : ['pg'];
    assert.throws(() => parseRules([{ ...MODULES, check, [key]: value }]), /is unknown/);
  }
}

// Modular monolith: a passing project has no findings
const passing = runProjectRules(project('modules-pass-', { files: passingMonolith, map: monolithMap }));
assert.deepEqual(lines(passing), []);
assert.ok(passing.notes.includes('PROJECT-MOD-002 lists retired for module db, which no entry file exports.'));

// Modular monolith: each message, at its file and line
const failing = runProjectRules(project('modules-fail-', { files: failingMonolith, map: monolithMap }));
assert.deepEqual(lines(failing), [
  'src/db/index.ts:1 module db exports poolStats, which the module map does not declare',
  'src/models/bad.ts:1 module models may not import module db',
  'src/models/index.ts:1 module models exports Hidden, which the module map does not declare',
  'src/orphan.ts:1 no module owns this file',
  'src/services/order.ts:2 imports src/db/pool.ts, which is inside module db; its entry is src/db/index.ts',
  'src/services/order.ts:3 module services may not import pg',
].sort());
const finding = toFinding(failing.open.find((hit) => hit.file === 'src/models/bad.ts'));
assert.equal(finding.rule, 'PROJECT-MOD-001');
assert.equal(finding.fix, MODULES.fix);
assert.equal(finding.mode, 'block');

// Entry globs: every file a pattern matches is an entry, and an entry pattern matching nothing is a note
const globMap = {
  version: 1,
  layout: 'modular-monolith',
  modules: {
    db: { owns: ['src/db/**'], mayImport: [], entry: ['src/db/public/*.ts'], exports: ['createPool'] },
    services: { owns: ['src/services/**'], mayImport: ['db'] },
    gone: { owns: ['src/gone/**'], mayImport: [], entry: ['src/gone/*.ts'] },
  },
};
const globPassing = {
  'src/db/public/index.ts': "export { createPool } from '../pool';\n",
  'src/db/pool.ts': 'export function createPool() { return 1; }\n',
  'src/services/order.ts': [
    "import { createPool } from '../db/public/index';",
    'export const pool = createPool;',
    '',
  ].join('\n'),
};
const globPassed = runProjectRules(project('modules-glob-pass-', { files: globPassing, map: globMap }));
assert.deepEqual(lines(globPassed), []);
assert.ok(globPassed.notes.includes('PROJECT-MOD-002 entry src/gone/*.ts for module gone matches no file.'));

const globFailing = {
  ...globPassing,
  'src/db/public/index.ts': "export { createPool, poolStats } from '../pool';\n",
  'src/db/pool.ts': 'export function createPool() { return 1; }\nexport function poolStats() { return 2; }\n',
  'src/services/deep.ts': "import { createPool } from '../db/pool';\nexport const pool = createPool;\n",
};
const globFailed = runProjectRules(project('modules-glob-fail-', { files: globFailing, map: globMap }));
assert.deepEqual(lines(globFailed), [
  'src/db/public/index.ts:1 module db exports poolStats, which the module map does not declare',
  'src/services/deep.ts:1 imports src/db/pool.ts, which is inside module db; its entry is src/db/public/*.ts',
].sort());

// Monorepo: workspace packages import each other by name and by deep path
const monorepo = runProjectRules(project('modules-mono-pass-', {
  files: passingMonorepo, map: monorepoMap, rules: monorepoRules,
}));
assert.deepEqual(lines(monorepo), []);
const monorepoFail = runProjectRules(
  project('modules-mono-fail-', { files: failingMonorepo, map: monorepoMap, rules: monorepoRules }),
);
assert.deepEqual(lines(monorepoFail), [
  'packages/api/src/deep.ts:1 imports packages/db/src/pool.ts, which is inside module db; '
    + 'its entry is packages/db/src/index.ts',
  'packages/api/src/pg.ts:1 module api may not import pg',
  'packages/api/src/web.ts:1 module api may not import module web',
  'packages/db/src/index.ts:1 module db exports poolStats, which the module map does not declare',
  'packages/extra/x.ts:1 no module owns this file',
].sort());

// Cycles: one hit at the first file of the smallest module
const cycleFiles = {
  'src/app/main.ts': "import { util } from '../lib/util';\nexport const main = util;\n",
  'src/lib/util.ts': "import { main } from '../app/main';\nexport const util = main;\n",
};
const cycleMap = {
  version: 1,
  layout: 'modular-monolith',
  modules: {
    app: { owns: ['src/app/**'], mayImport: ['lib'] },
    lib: { owns: ['src/lib/**'], mayImport: ['app'] },
  },
};
const cycle = runProjectRules(project('modules-cycle-', { files: cycleFiles, map: cycleMap }));
assert.deepEqual(cycle.open.map((hit) => [hit.file, hit.line, hit.path]), [
  ['src/app/main.ts', 1, ['app', 'lib', 'app']],
]);

// Ownership: a file two modules own is reported once and a file no module owns is reported
const shared = {
  version: 1,
  layout: 'modular-monolith',
  modules: {
    a: { owns: ['src/a/**', 'src/shared/**'], mayImport: '*' },
    b: { owns: ['src/b/**', 'src/shared/**'], mayImport: '*' },
  },
};
const overlap = runProjectRules(project('modules-overlap-', {
  files: { 'src/shared/x.ts': "import './y';\n", 'src/shared/y.ts': '', 'src/nowhere.ts': '' },
  map: shared,
}));
assert.deepEqual(lines(overlap), [
  'src/nowhere.ts:1 no module owns this file',
  'src/shared/x.ts:1 modules a and b both own this file',
  'src/shared/y.ts:1 modules a and b both own this file',
].sort());

// Baseline: accepting a hit hides it, and a second one of the same kind still shows
const root = project('modules-baseline-', { files: failingMonolith, map: monolithMap });
const pg = runProjectRules(root).open.find((hit) => hit.message === 'module services may not import pg');
const file = 'src/services/order.ts';
const accepted = { rule: MODULES.id, file, what: pg.what, text: pg.text, at: new Date().toISOString() };
saveBaseline(root, () => [{ ...accepted, by: 'Owner' }]);
assert.equal(runProjectRules(root).open.some((hit) => hit.message.includes('pg')), false);
const again = runProjectRules(root);
assert.equal(again.rules.find((rule) => rule.id === MODULES.id).accepted, 1);
fs.appendFileSync(path.join(root, file), "import { Pool } from 'pg';\n");
assert.deepEqual(
  runProjectRules(root).open.filter((hit) => hit.message.includes('pg')).map((hit) => hit.line),
  [4],
);
assert.equal(loadBaseline(root).length, 1);
acceptFindings(root, runProjectRules(root), { by: 'Owner', reason: 'Reviewed', at: new Date().toISOString() });
assert.deepEqual(runProjectRules(root).open, []);

// Without a module map, both checks report nothing and say so
const noMap = runProjectRules(project('modules-nomap-', { files: failingMonolith }));
assert.deepEqual(noMap.open, []);
assert.ok(noMap.notes.includes('PROJECT-MOD-001 checks nothing: the project has no module map.'));
assert.ok(noMap.notes.includes('PROJECT-MOD-002 checks nothing: the project has no module map.'));

console.log('Module rules passed');
