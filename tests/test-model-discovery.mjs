import './helpers/test-home.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { listModels } from '../dist/providers/discovery.js';
import { listClaudeApiModels } from '../dist/providers/claude-api.js';
import { listGeminiApiModels } from '../dist/providers/gemini.js';
import { listOpenAiModels } from '../dist/providers/openai-api.js';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'nativ-disc-'));
const t = 1_000_000;
let listCalls = 0;
const catalog = {
  models: [
    { slug: 'm-a', visibility: 'list' },
    { slug: 'm-b', visibility: 'list' },
    { slug: 'm-hidden', visibility: 'hide' },
  ],
};
const spawn = async (command, args) => {
  const ok = { code: 0, stderr: '', timedOut: false };
  if (args.includes('models')) {
    listCalls += 1;
    return { ...ok, stdout: JSON.stringify(catalog) };
  }
  return { ...ok, stdout: 'ok' };
};
const test = async (name, body) => {
  await body();
};
// Fake store: only NATIV_ variables count, the real OS store is never read.
const fakeSource = (p, d) => {
  const name = p.split('-')[0].toUpperCase().replace('CLAUDE', 'ANTHROPIC');
  const has = Object.keys(d.env ?? {}).some((k) => k.startsWith('NATIV_') && k.includes(name));
  return has ? 'nativ environment variable' : null;
};
const base = { now: () => t, env: {}, keySource: fakeSource, hasBinary: () => true, spawn };

// A provider without access lists price-file models, all locked.
const locked = await listModels(root, 'claude-cli', { ...base, hasBinary: () => false });
assert.equal(locked.locked, true);
assert.equal(locked.source, 'prices');
assert.ok(locked.models.length > 0 && locked.models.every((m) => m.locked));
assert.notEqual(locked.access.state, 'connected');

await test('cache and refresh', async () => {
// Cache, then refresh bypasses it; the fakes make codex connected, so this always runs.
const first = await listModels(root, 'codex-cli', base);
assert.equal(first.access.state, 'connected');
assert.equal(first.source, 'cli');
assert.equal(first.locked, false);
assert.deepEqual(first.models.map((m) => m.id), ['m-a', 'm-b']);
const before = listCalls;
const cached = await listModels(root, 'codex-cli', base);
assert.equal(cached.source, 'cache');
assert.equal(listCalls, before);
const fresh = await listModels(root, 'codex-cli', { ...base, refresh: true });
assert.equal(fresh.source, 'cli');
assert.ok(listCalls > before);
assert.equal(fresh.models[0].efforts, null);
});

// claude-cli has no list command: the price file is its normal source, not an error.
const claude = await listModels(root, 'claude-cli', base);
assert.equal(claude.listError, undefined);
assert.equal(claude.source, 'prices');

// A connected gemini-api lists models from the API.
const geminiFetch = async () =>
  new Response(JSON.stringify({ models: [{ name: 'models/g-one' }] }), { status: 200 });
const gemini = await listModels(root, 'gemini-api', {
  ...base,
  env: { NATIV_GEMINI_API_KEY: 'test-key-123' },
  fetch: geminiFetch,
});
assert.equal(gemini.access.state, 'connected');
assert.equal(gemini.source, 'api');
assert.deepEqual(gemini.models.map((m) => m.id), ['g-one']);

// A rejected key is reported with its code and marks the API route signed out.
const rejRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'nativ-disc-rej-'));
const rej = await listModels(rejRoot, 'claude-api', {
  ...base, env: { NATIV_ANTHROPIC_API_KEY: 'k' }, refresh: true,
  fetch: async () => new Response('{}', { status: 401 }),
});
assert.match(rej.listError, /^NO_CREDENTIALS/);
assert.equal(rej.access.state, 'signed-out');
assert.equal(rej.source, 'prices');
assert.deepEqual(rej.models, [], 'a failed API listing shows no models');

// Claude efforts come from capabilities.effort; gemini drops non-chat models.
const effRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'nativ-disc-eff-'));
const eff = await listModels(effRoot, 'claude-api', {
  ...base, env: { NATIV_ANTHROPIC_API_KEY: 'k' }, refresh: true,
  fetch: async () => new Response(JSON.stringify({ data: [{ id: 'c-one',
    capabilities: { effort: { low: { supported: true }, max: { supported: false } } } }] })),
});
assert.deepEqual(eff.models[0].efforts, ['low']);
const gRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'nativ-disc-g-'));
const gem2 = await listModels(gRoot, 'gemini-api', {
  ...base, env: { NATIV_GEMINI_API_KEY: 'k' }, refresh: true,
  fetch: async () => new Response(JSON.stringify({ models: [
    { name: 'models/g-chat', supportedGenerationMethods: ['generateContent'] },
    { name: 'models/g-tts', supportedGenerationMethods: ['generateContent'] },
  ] })),
});
assert.deepEqual(gem2.models.map((m) => m.id), ['g-chat']);
// gemini-cli has no list command: price-file source, never a listError.
const gcli = await listModels(root, 'gemini-cli', { ...base, refresh: true });
assert.equal(gcli.source, 'prices');
assert.equal(gcli.listError, undefined);

// A failed connection must not echo the HTTP client's text, which may hold the key.
const MARKER = 'marker-key-7f3a';
const leakyFetch = async () => {
  const cause = new TypeError(`invalid header value Bearer ${MARKER}`);
  throw new TypeError(`fetch failed: Bearer ${MARKER}`, { cause });
};
const assertNoMarker = (error) => {
  assert.equal(error.code, 'TRANSIENT');
  assert.equal(error.message.includes(MARKER), false);
  assert.equal(String(error.stack).includes(MARKER), false);
  assert.equal(error.cause, undefined);
};
const listers = [
  ['openai', listOpenAiModels, 'NATIV_OPENAI_API_KEY'],
  ['claude', listClaudeApiModels, 'NATIV_ANTHROPIC_API_KEY'],
  ['gemini', listGeminiApiModels, 'NATIV_GEMINI_API_KEY'],
];
for (const [name, list, variable] of listers) {
  await test(`${name} network error carries no client text`, async () => {
    const failure = await list(root, { env: { [variable]: MARKER }, fetch: leakyFetch })
      .then(() => null, (error) => error);
    assert.ok(failure, `${name} should reject`);
    assertNoMarker(failure);
  });
}
console.log('model discovery ok');
