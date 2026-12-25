import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { findModelPricing, loadModelPrices } from '../dist/core/prices.js';
import { priceUsageUsd, isPricedModel } from '../dist/core/telemetry.js';

const usage = { inputTokens: 1_000_000, outputTokens: 0, cacheCreationTokens: 0, cacheReadTokens: 0 };

assert.equal(priceUsageUsd('claude-sonnet-5', usage), 2, 'known model is priced');
assert.equal(priceUsageUsd('claude-sonnet-5-20260101', usage), 2, 'dated variant uses its prefix');
assert.equal(priceUsageUsd('mystery-model', usage), null, 'unknown model costs null, never 0');
assert.equal(findModelPricing('mystery-model'), null);
assert.equal(isPricedModel('mystery-model'), false);

const pkg = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf-8'));
assert.ok(pkg.files.includes('data'), 'data/ ships in the package');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'prices-'));
try {
  fs.mkdirSync(path.join(root, '.ai'));
  fs.mkdirSync(path.join(root, '.nativ'));
  const override = { models: { 'claude-sonnet-5': { family: 'claude', inputPerM: 9, outputPerM: 9,
    cacheWritePerM: 9, cacheReadPerM: 9, tier: 2 }, 'my-model': { family: 'x', inputPerM: 1,
    outputPerM: 1, cacheWritePerM: 1, cacheReadPerM: 1, tier: null } } };
  fs.writeFileSync(path.join(root, '.nativ', 'model-prices.json'), JSON.stringify(override));
  assert.equal(findModelPricing('claude-sonnet-5', root).inputPerM, 9, 'override replaces a price');
  assert.ok(findModelPricing('my-model', root), 'override adds a model');
  assert.ok(loadModelPrices(root)['claude-opus-5'], 'shipped rows remain');
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}
// Current Claude rows carry the official prices and sit before the older model of their line.
const shipped = JSON.parse(fs.readFileSync(new URL('../data/model-prices.json', import.meta.url), 'utf-8'));
const current = {
  'claude-fable-5-2': [8, 40, 10, 0.2, 'claude-fable-5-1'],
  'claude-opus-5-6': [4, 20, 5, 0.2, 'claude-opus-5-5'],
  'claude-sonnet-5-6': [2, 10, 2.5, 0.1, 'claude-sonnet-5-5'],
};
const order = Object.keys(shipped.models);
for (const [id, [input, output, cacheWrite, cacheRead, older]] of Object.entries(current)) {
  const row = findModelPricing(id);
  assert.deepEqual(
    [row.inputPerM, row.outputPerM, row.cacheWritePerM, row.cacheReadPerM],
    [input, output, cacheWrite, cacheRead],
    id,
  );
  assert.equal(row.family, 'claude', id);
  assert.ok(order.indexOf(id) < order.indexOf(older), `${id} is listed before ${older}`);
}

console.log('test-model-prices passed');
