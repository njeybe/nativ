import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import { runSettingsSet } from '../src/commands/settings.ts';
import { runModelsSet, pickSuggestedModel } from '../src/commands/models.ts';
import { settingsWrite, loadSettings, settingKeys } from '../src/modules/settings/index.ts';

delete process.env.NATIV_ROLE;
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'settings-set-'));
fs.mkdirSync(path.join(root, '.ai'));
const file = settingsWrite.projectConfigPath(root);
const read = () => JSON.parse(fs.readFileSync(file, 'utf8'));
const owner = { interactive: true };

const logs = [];
const errors = [];
console.log = (...a) => logs.push(a.join(' '));
console.error = (...a) => errors.push(a.join(' '));
const reset = () => { logs.length = 0; errors.length = 0; process.exitCode = 0; };

// valid sets, unknown keys survive
settingsWrite.mutateProjectConfig(root, (c) => { c.custom = 1; });
runSettingsSet('roles.pm.model', 'big-model', root, owner);
assert.match(logs.join('\n'), /roles\.pm\.model: null -> "big-model"/);
runSettingsSet('roles.pm.effort', 'high', root, owner);
runSettingsSet('checks.project', 'npm test, npm run lint', root, owner);
runSettingsSet('routing.auto', 'true', root, owner);
assert.equal(read().custom, 1);
assert.equal(read().roles.pm.model, 'big-model');
assert.deepEqual(loadSettings(root).checks.project, ['npm test', 'npm run lint']);
runSettingsSet('checks.project', '["a b"]', root, owner);
assert.deepEqual(loadSettings(root).checks.project, ['a b']);
assert.equal(loadSettings(root).routing.auto, true);

// invalid sets write nothing
reset();
const before = fs.readFileSync(file, 'utf8');
runSettingsSet('roles.pm.effort', 'huge', root, owner);
assert.match(errors.join('\n'), /effort must be one of/);
runSettingsSet('routing.auto', 'maybe', root, owner);
assert.match(errors.join('\n'), /routing\.auto must be true or false/);
runSettingsSet('queue.concurrency', '3', root, owner);
assert.match(errors.join('\n'), /Unknown setting/);
assert.equal(process.exitCode, 1);
assert.equal(fs.readFileSync(file, 'utf8'), before);

// headless and agent runs are refused
reset();
process.stdin.isTTY = false;
runSettingsSet('routing.auto', 'false', root);
assert.match(errors.join('\n'), /needs an interactive terminal/);
process.env.NATIV_ROLE = 'worker';
runSettingsSet('routing.auto', 'false', root, owner);
runModelsSet('pm', root, { ...owner, model: 'cheap' });
delete process.env.NATIV_ROLE;
assert.equal(fs.readFileSync(file, 'utf8'), before);

// test integrity: owner sets block or off, the rest of the file stays; warn is refused
reset();
assert.ok(settingKeys().includes('testIntegrity'));
runSettingsSet('testIntegrity', 'off', root, owner);
assert.match(logs.join('\n'), /testIntegrity: "block" -> "off"/);
assert.equal(read().testIntegrity, 'off');
assert.equal(read().custom, 1);
assert.equal(read().roles.pm.model, 'big-model');
runSettingsSet('testIntegrity', 'block', root, owner);
assert.equal(read().testIntegrity, 'block');

reset();
const beforeRefused = fs.readFileSync(file, 'utf8');
runSettingsSet('testIntegrity', 'warn', root, owner);
assert.match(errors.join('\n'), /testIntegrity must be block or off/);
reset();
runSettingsSet('testIntegrity', 'maybe', root, owner);
assert.match(errors.join('\n'), /testIntegrity must be block or off/);
assert.equal(process.exitCode, 1);
assert.equal(fs.readFileSync(file, 'utf8'), beforeRefused);

// test integrity is owner only too: agents and headless runs are refused
reset();
process.env.NATIV_ROLE = 'worker';
runSettingsSet('testIntegrity', 'off', root, owner);
delete process.env.NATIV_ROLE;
runSettingsSet('testIntegrity', 'off', root);
assert.match(errors.join('\n'), /is for the owner/);
assert.match(errors.join('\n'), /needs an interactive terminal/);
assert.equal(fs.readFileSync(file, 'utf8'), beforeRefused);

// models set shortcut
reset();
runModelsSet('verifier', root, { ...owner, provider: 'claude-cli', model: 'small', effort: 'low' });
assert.deepEqual(read().roles.verifier, { provider: 'claude-cli', model: 'small', effort: 'low' });
reset();
runModelsSet('nobody', root, { ...owner, model: 'x' });
assert.match(errors.join('\n'), /Unknown role/);

// --suggested: no plan means no pick, and nothing changes
reset();
const unchanged = fs.readFileSync(file, 'utf8');
runModelsSet('pm', root, { ...owner, suggested: true });
assert.match(logs.join('\n'), /No suggested model for pm/);
assert.equal(fs.readFileSync(file, 'utf8'), unchanged);

// the pick: worker maps to scorecard doer roles, others to their own name
const pick = (model, attempts) => ({ model, attempts, passRate: 1, avgCostUsd: 1 });
const rows = [
  { role: 'backend', kind: 'unit', suggestion: pick('doer-a', 5), note: null },
  { role: 'frontend', kind: 'ui', suggestion: pick('doer-b', 9), note: null },
  { role: 'pm', kind: 'unit', suggestion: pick('pm-pick', 6), note: null },
  { role: 'verifier', kind: 'unit', suggestion: null, note: 'not enough data' },
];
assert.equal(pickSuggestedModel(rows, 'worker'), 'doer-b');
assert.equal(pickSuggestedModel(rows, 'pm'), 'pm-pick');
assert.equal(pickSuggestedModel(rows, 'verifier'), null);

fs.rmSync(root, { recursive: true, force: true });
console.error = console.error.bind(console);
process.exitCode = 0;
process.stdout.write('settings-set ok\n');
