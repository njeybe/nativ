import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { memoryFiles } from '../dist/core/rules/rule-files.js';
import { parseRules } from '../dist/core/rules/rule-config.js';
import { readModule } from '../dist/core/rules/module-refs.js';
import { evaluateRules, runProjectRules, toFinding } from '../dist/core/rules/run-rules.js';

const base = { id: 'NATIV-ARCH-001', files: ['src/'], reason: 'Test', fix: 'Remove import.' };
const [imports, cycles] = parseRules([
  { ...base, check: 'imports', forbid: ['pg'], except: ['src/db/'] },
  { ...base, id: 'NATIV-ARCH-002', check: 'cycles' },
]);
const app = 'src/a.ts';
const barrel = 'src/db/index.ts';
function check(code, options = {}, extra = {}) {
  return evaluateRules([{ ...imports, ...options }], memoryFiles({ [app]: code, ...extra })).open;
}
assert.equal(check("import 'pg';")[0].message, 'imports pg');
assert.equal(check("import 'pg/lib/x';").length, 1);
assert.equal(check("import 'pg-pool';").length, 0);
assert.equal(check("import '@scope/a'; import '@other/a';", { forbid: ['@scope/*'] }).length, 1);
assert.equal(check("import 'fs'; import 'node:fs'; import 'os';", { forbid: ['fs'] }).length, 2);
for (const call of ['require', 'import']) {
  assert.equal(check(call + "('pg');").length, 1);
  assert.equal(check(call + "('ok');").length, 0);
}
assert.equal(check("// import 'pg'\nconst s = \"import 'pg'\"; const t = `require('pg')`;").length, 0);
const alias = {
  'tsconfig.json': '{"compilerOptions":{"paths":{"@/*":["src/*"]}}}',
  [barrel]: '',
};
assert.equal(check("import '@/db';", { forbid: ['src/db/**'] }, alias).length, 1);
assert.equal(check("import '@/db';", { forbid: ['src/lib/**'] }, alias).length, 0);
const use = "import { Pool, Client } from './db';";
const db = { [barrel]: "export { Pool, Client } from 'pg';" };
assert.equal(check(use, {}, db).length, 1);
assert.equal(check(use, {}, db)[0].message, 'imports pg through ' + barrel);
assert.equal(check(use, { except: [] }, db).length, 2);
assert.equal(check(use, {}, { [barrel]: "export * from 'pg'; export class Pool {} export class Client {}" }).length, 0);
const types = { allowTypeImports: true };
assert.equal(check("import type { Pool } from 'pg';").length, 1);
assert.equal(check("import type { Pool } from 'pg';", types).length, 0);
assert.equal(check(use, types, { [barrel]: "export type { Pool } from 'pg';" }).length, 0);
assert.equal(check(use, types, db).length, 1);
const allow = { forbid: undefined, allow: [barrel, 'pg'] };
assert.equal(check(use + "import 'pg';", allow, db).length, 0);
assert.equal(check("import 'lodash';", allow)[0].message, 'imports lodash, which is not on the allowed list');
assert.equal(check('', {}, { 'other.ts': "import 'pg';", [barrel]: "import 'pg';" }).length, 0);
assert.equal(runProjectRules('.', { rules: [{ ...imports, mode: 'off' }] }), null);

const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'rules-architecture-'));
try {
  execFileSync('git', ['init', '-q'], { cwd: temp });
  fs.mkdirSync(path.join(temp, 'src'));
  const file = path.join(temp, app);
  fs.writeFileSync(file, "import 'pg';");
  assert.equal(runProjectRules(temp, { rules: [imports] }).open[0].file, app);
  fs.writeFileSync(file, "import 'ok';");
  assert.equal(runProjectRules(temp, { rules: [imports] }).open.length, 0);
} finally {
  fs.rmSync(temp, { recursive: true, force: true });
}

const b = 'src/b.ts';
const c = 'src/c.ts';
const pair = { [app]: "import './b';", [b]: "require('./a');" };
function cycle(files, targets) {
  return evaluateRules([cycles], memoryFiles(files), { targets }).open;
}
assert.deepEqual(cycle(pair).map((hit) => hit.path), [[app, b, app], [b, app, b]]);
assert.deepEqual(cycle({ ...pair, [c]: "import './c';" }, [app]).map((hit) => hit.path), [[app, b, app]]);
assert.deepEqual(cycle({ [app]: "import './a';" })[0].path, [app, app]);
const triple = { ...pair, [b]: "export * from './c';", [c]: "import './a';" };
assert.deepEqual(cycle(triple)[0].path, [app, b, c, app]);
assert.deepEqual(cycle({ ...triple, [b]: "import './c'; import './a';" })[0].path, [app, b, app]);
for (const code of ["import type { A } from './a';", "import('./a');"]) {
  assert.equal(cycle({ ...pair, [b]: code }).length, 0);
}
assert.equal(toFinding(cycle(pair)[0]).message, 'imports src/b.ts, which leads back to this file');
const chain = {};
for (let i = 0; i < 20000; i++) chain['src/' + i + '.ts'] = "import './" + (i + 1) + "';";
assert.equal(cycle(chain).length, 0);

const visited = new Set();
function walk(file) {
  if (visited.has(file.href)) return;
  visited.add(file.href);
  for (const ref of readModule(fs.readFileSync(file, 'utf8')).refs) {
    if (ref.via !== 'dynamic' && ref.spec.startsWith('.')) walk(new URL(ref.spec, file));
  }
}
walk(new URL('../dist/modules/guards/index.js', import.meta.url));
assert.ok(visited.has(new URL('../dist/core/rules/engine.js', import.meta.url).href));
assert.ok(!visited.has(new URL('../dist/core/rules/run-rules.js', import.meta.url).href));
