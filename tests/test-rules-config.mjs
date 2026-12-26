import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { loadRules, parseRules } from '../dist/core/rules/rule-config.js';
import { settingsWrite } from '../dist/modules/settings/index.js';

const rule = {
  id: 'NATIV-ARCH-001', check: 'imports', files: ['src/**'], forbid: ['pg'],
  reason: 'Keep the driver private.', fix: 'Use a repository.',
};
assert.deepEqual(parseRules([{ ...rule, files: ['./src\\**'] }]), [
  { ...rule, except: [], mode: 'warn', allowTypeImports: false },
]);
function fails(raw, suffix) {
  assert.throws(() => parseRules(raw), { message: 'Setting rules' + suffix + '.' });
}
fails({}, ' must be a list');
fails([null], '[0] must be an object');
fails([rule, rule], '[1].id duplicates NATIV-ARCH-001');
function bad(change, problem) {
  fails([{ ...rule, ...change }], '[0].' + problem);
}
bad({ fielsd: [] }, 'fielsd is unknown');
bad(
  { check: 'cycle' },
  'check must be one of imports, cycles, code, raw-sql, db-tables, design-tokens, modules, exports',
);
bad({ mode: null }, 'mode must be off, warn or block');
bad({ id: 'foo' }, 'id must use capital letters and digits in groups followed by a three-digit number');
for (const area of ['SHAPE', 'CONFIG', 'STYLE', 'API', 'UI']) {
  bad({ id: 'NATIV-' + area + '-002' }, 'id uses a reserved area');
}
for (const files of [[], 'a', [null], [''], ['{a,b}'], ['[a]'], ['!a'], ['a/../b'], ['/a'], ['C:\\a']]) {
  bad({ files }, 'files must be a list of file patterns');
}
bad({ except: [] }, 'except must be a list of file patterns');
bad({ forbid: ['../pg'] }, 'forbid must be a list of import patterns');
bad({ allowTypeImports: 1 }, 'allowTypeImports must be true or false');
bad({ check: 'cycles' }, 'forbid is unknown');
for (const key of ['reason', 'fix']) {
  for (const value of [undefined, ' ', 'a'.repeat(301)]) {
    bad({ [key]: value }, key + ' must be non-empty text of at most 300 characters');
  }
}
const { forbid, ...neither } = rule;
for (const entry of [neither, { ...rule, allow: ['fs'] }]) {
  fails([entry], '[0].forbid must be set exactly when allow is absent');
}
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'rules-config-'));
process.env.NATIV_HOME = path.join(temp, 'home');
try {
  const root = path.join(temp, 'project');
  fs.mkdirSync(root);
  const config = settingsWrite.projectConfigPath(root);
  assert.deepEqual(loadRules(root), []);
  fs.mkdirSync(path.dirname(config), { recursive: true });
  fs.writeFileSync(config, '{}');
  assert.deepEqual(loadRules(root), []);
  fs.writeFileSync(config, '{');
  assert.throws(() => loadRules(root), { message: 'Setting rules requires valid JSON in the project config.' });
  fs.writeFileSync(config, JSON.stringify({ rules: [rule] }));
  assert.deepEqual(loadRules(root), parseRules([rule]));
} finally {
  fs.rmSync(temp, { recursive: true, force: true });
}
bad({ check: 'code', forbid: ['/* comment */'] }, 'forbid[0] has no code in it');
bad({ check: 'code', forbid: [] }, 'forbid must be a list of code snippets');
for (const check of ['raw-sql', 'db-tables', 'design-tokens']) bad({ check }, 'forbid is unknown');
