import assert from 'node:assert/strict';
import { resolveAgentModelAlias, resolveModelTier } from '../dist/core/prices.js';

const expected = {
  'claude-fable-5-2': 3, 'claude-opus-5-6': 3, 'claude-sonnet-5-6': 2,
  'claude-fable-5-1': 3, 'claude-opus-5-5': 3, 'claude-opus-4-6-thinking': 3,
  'claude-sonnet-5-5': 2, 'claude-sonnet-4-6': 2, 'claude-haiku-5-5': 1,
  'claude-opus-9-9': 3, 'gpt-6-luna': 3, 'gpt-5.6-terra': 2, 'gpt-5.6-luna': 1,
  'gpt-oss-120b': null, 'gemini-4-argon': 3, 'gemini-4-carbon': 3,
  'gemini-4-hydrogen': 2, 'gemini-4-neon': 2, 'gemini-3.1-pro-preview': 2,
  'gemini-3.8-flash': 1, 'gemini-3.5-flash-lite': 0, 'gemini-flash-latest': 1,
  'gemini-pro-latest': 2, 'gemini-4-hydrogen-high': 2, 'gemini-3.8-flash-medium': 1,
  'mystery-model': null,
};
for (const [id, tier] of Object.entries(expected)) {
  assert.equal(resolveModelTier(id), tier, id);
}
console.log('model tiers ok');

// Current Claude models: rule efforts and the agent alias match their line.
const current = { 'claude-fable-5-2': 'fable', 'claude-opus-5-6': 'opus', 'claude-sonnet-5-6': 'sonnet' };
for (const [id, alias] of Object.entries(current)) {
  assert.deepEqual(resolveModelEfforts(id), ['low', 'medium', 'high', 'xhigh', 'max'], id);
  assert.equal(resolveAgentModelAlias(id), alias, id);
}

// Effort rules: the data file fills gaps, legacy models stay null.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { resolveModelEfforts } from '../dist/core/prices.js';
import { listModels } from '../dist/providers/discovery.js';

const full = ['low', 'medium', 'high', 'xhigh', 'max'];
assert.deepEqual(resolveModelEfforts('claude-opus-4-8'), full);
assert.deepEqual(resolveModelEfforts('claude-opus-4-6'), ['low', 'medium', 'high', 'max']);
for (const id of ['claude-haiku-4-5', 'claude-sonnet-4-5', 'claude-opus-4-1', 'claude-sonnet-4-20250514', 'claude-3-5-haiku']) {
  assert.equal(resolveModelEfforts(id), null, id);
}
assert.equal(resolveModelEfforts('gpt-6-luna'), null);

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'nativ-eff-'));
fs.mkdirSync(path.join(root, '.ai'));
fs.mkdirSync(path.join(root, '.nativ'));
fs.writeFileSync(
  path.join(root, '.nativ', 'model-prices.json'),
  JSON.stringify({ effortRules: [{ pattern: '^claude-opus-4-8', efforts: ['low', 'high'] }] }),
);
assert.deepEqual(resolveModelEfforts('claude-opus-4-8', root), ['low', 'high']);

// Disconnected: price-file models get rule efforts.
const offline = { now: () => 1_000_000, env: {}, keySource: () => null, hasBinary: () => false };
const list = await listModels(root, 'claude-cli', offline);
const byId = Object.fromEntries(list.models.map((m) => [m.id, m.efforts]));
assert.deepEqual(byId['claude-opus-4-8'], ['low', 'high']);
assert.equal(byId['claude-haiku-4-5'], null);
assert.deepEqual(byId['claude-opus-4-7'], full);

// Provider metadata wins over a rule; a gap gets the rule.
const catalog = {
  models: [
    { slug: 'claude-opus-4-8', visibility: 'list', supported_reasoning_levels: [{ effort: 'medium' }] },
    { slug: 'claude-opus-4-7', visibility: 'list' },
  ],
};
const spawn = async (command, args) => {
  const ok = { code: 0, stderr: '', timedOut: false };
  return { ...ok, stdout: args.includes('models') ? JSON.stringify(catalog) : 'ok' };
};
const live = { ...offline, hasBinary: () => true, spawn, refresh: true };
const online = await listModels(root, 'codex-cli', live);
const got = Object.fromEntries(online.models.map((m) => [m.id, m.efforts]));
assert.deepEqual(got['claude-opus-4-8'], ['medium']);
assert.deepEqual(got['claude-opus-4-7'], full);
console.log('model efforts ok');
