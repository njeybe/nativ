// Connect, key and disconnect routes; no real CLI or credential store is touched.
import './helpers/test-home.mjs';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { startStudioServer } from '../dist/server/studio-server.js';
import { STUDIO_KEY_COOKIE, createStudioSession } from '../dist/server/studio-session.js';
import { handleProviderKey } from '../dist/server/routes/connect-routes.js';

let failures = 0;
async function test(name, fn) {
  try {
    await fn();
    console.log(`  ok  ${name}`);
  } catch (err) {
    failures++;
    console.error(`  FAIL ${name}\n${err.stack ?? err}`);
  }
}

function post(baseUrl, pathname, body, cookie) {
  const data = JSON.stringify(body);
  const headers = { 'Content-Type': 'application/json' };
  if (cookie) headers.Cookie = cookie;
  return new Promise((resolve, reject) => {
    const req = http.request(new URL(pathname, baseUrl), { method: 'POST', headers }, (res) => {
      let text = '';
      res.setEncoding('utf8');
      res.on('data', (c) => (text += c));
      res.on('end', () => resolve({ status: res.statusCode, text, body: text ? JSON.parse(text) : null }));
    });
    req.on('error', reject);
    req.end(data);
  });
}

async function withStudio(fn) {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'nativ-connect-api-'));
  fs.mkdirSync(path.join(cwd, '.ai'));
  const plan = { projectName: 'demo', overallStatus: 'in_progress', activeMilestoneId: null, milestones: [] };
  fs.writeFileSync(path.join(cwd, '.ai', 'master_plan.json'), JSON.stringify(plan));
  const human = createStudioSession();
  const studio = await startStudioServer({ port: 0, cwd, connections: { dev: null, prod: null }, human });
  const key = new URL(human.launchUrl('http://127.0.0.1:1/')).searchParams.get('key');
  try {
    await fn(studio, `${STUDIO_KEY_COOKIE}=${key}`);
  } finally {
    await studio.close();
    fs.rmSync(cwd, { recursive: true, force: true });
  }
}

console.log('studio connect routes');
const FAKE = 'placeholder-not-a-real-value';

await test('all three refuse a request without the key', async () => {
  await withStudio(async (studio) => {
    for (const p of ['connect', 'key', 'disconnect']) {
      const r = await post(studio.url, `/api/pipeline/providers/${p}`, { provider: 'claude-api', key: FAKE });
      assert.equal(r.status, 403);
      assert.equal(r.body.code, 'HUMAN_KEY_REQUIRED');
    }
  });
});

await test('connect on an API provider is LOGIN_UNSUPPORTED', async () => {
  await withStudio(async (studio, cookie) => {
    const r = await post(studio.url, '/api/pipeline/providers/connect', { provider: 'openai-api' }, cookie);
    assert.equal(r.status, 400);
    assert.equal(r.body.code, 'LOGIN_UNSUPPORTED');
  });
});

await test('key route validates provider and value without echoing it', async () => {
  await withStudio(async (studio, cookie) => {
    const bad = await post(studio.url, '/api/pipeline/providers/key', { provider: 'claude-cli', key: FAKE }, cookie);
    assert.equal(bad.status, 400);
    assert.equal(bad.body.code, 'VALIDATION_ERROR');
    assert.ok(!bad.text.includes(FAKE));
    const empty = await post(studio.url, '/api/pipeline/providers/key', { provider: 'claude-api', key: ' ' }, cookie);
    assert.equal(empty.status, 400);
  });
});

// Injected store, env and provider replies: no real store or provider is touched.
const ACCEPT_BODY = JSON.stringify({ data: [{ id: 'x' }], models: [{ name: 'models/x' }] });
const acceptFetch = async () => new Response(ACCEPT_BODY, { status: 200 });
const replyWith = (status) => async () => new Response('{}', { status });

function deps(connected, log, fetch = acceptFetch, env = {}) {
  return {
    refuse: () => false,
    env,
    saveKey: (p, v) => {
      log.push(['save', p, v]);
      return { undo: () => log.push(['undo', p]) };
    },
    keySource: () => (connected ? 'system credential store' : null),
    fetch,
  };
}

await test('a key that passes the check is kept and answered masked', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'nativ-key-ok-'));
  const log = [];
  const ok = await handleProviderKey(root, { provider: 'gemini-api', key: FAKE }, deps(true, log));
  fs.rmSync(root, { recursive: true, force: true });
  assert.deepEqual(log, [['save', 'gemini-api', FAKE]]);
  assert.deepEqual(ok.body, { ok: true, source: 'system credential store', present: true });
  assert.ok(!JSON.stringify(ok).includes(FAKE));
});

await test('a key the provider rejects is never saved and reported without the key', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'nativ-key-bad-'));
  const log = [];
  const r = await handleProviderKey(root, { provider: 'gemini-api', key: FAKE }, deps(false, log, replyWith(401)));
  fs.rmSync(root, { recursive: true, force: true });
  assert.deepEqual(log, []);
  assert.deepEqual(r.body, { ok: false, code: 'KEY_REJECTED', state: 'failed', present: false, reason: r.body.reason });
  assert.ok(!JSON.stringify(r).includes(FAKE));
});

await test('rate-limited and unreachable keys are different 200 replies, neither saved', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'nativ-key-codes-'));
  const log = [];
  const limited = await handleProviderKey(root, { provider: 'openai-api', key: FAKE }, deps(false, log, replyWith(429)));
  const down = await handleProviderKey(root, { provider: 'openai-api', key: FAKE }, deps(false, log, async () => {
    throw new TypeError(`network ${FAKE}`);
  }));
  fs.rmSync(root, { recursive: true, force: true });
  assert.equal(limited.body.code, 'KEY_RATE_LIMITED');
  assert.equal(down.body.code, 'KEY_UNREACHABLE');
  assert.equal(limited.body.ok, false);
  assert.equal(down.body.ok, false);
  assert.deepEqual(log, []);
  assert.ok(!JSON.stringify([limited, down]).includes(FAKE));
});

await test('a key from a NATIV_ variable is a 409 that names the variable', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'nativ-key-env-'));
  const log = [];
  const env = { NATIV_GEMINI_API_KEY: 'placeholder-env-value' };
  await assert.rejects(
    handleProviderKey(root, { provider: 'gemini-api', key: FAKE }, deps(true, log, acceptFetch, env)),
    (e) => e.status === 409 && e.code === 'KEY_FROM_ENVIRONMENT' && e.message.includes('NATIV_GEMINI_API_KEY')
      && !e.message.includes(FAKE),
  );
  fs.rmSync(root, { recursive: true, force: true });
  assert.deepEqual(log, []);
});

await test('a value with spaces is a 400 that does not echo it', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'nativ-key-space-'));
  const log = [];
  await assert.rejects(
    handleProviderKey(root, { provider: 'gemini-api', key: `${FAKE} extra` }, deps(true, log)),
    (e) => e.status === 400 && e.code === 'VALIDATION_ERROR' && !e.message.includes(FAKE),
  );
  fs.rmSync(root, { recursive: true, force: true });
  assert.deepEqual(log, []);
});

await test('a store failure is a 503 without the key', async () => {
  const d = deps(true, []);
  d.saveKey = () => {
    const e = new Error(`boom ${FAKE}`);
    e.code = 'CREDENTIAL_STORE_UNAVAILABLE';
    throw e;
  };
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'nativ-key-503-'));
  await assert.rejects(
    handleProviderKey(root, { provider: 'gemini-api', key: FAKE }, d),
    (e) => e.status === 503 && e.code === 'CREDENTIAL_STORE_UNAVAILABLE' && !e.message.includes(FAKE),
  );
  fs.rmSync(root, { recursive: true, force: true });
});

await test('a key whose undo fails reports KEY_RESTORE_FAILED without the key', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'nativ-key-restore-'));
  const d = deps(false, []);
  d.saveKey = () => ({
    undo: () => {
      throw new Error(`undo ${FAKE}`);
    },
  });
  const r = await handleProviderKey(root, { provider: 'openai-api', key: FAKE }, d);
  fs.rmSync(root, { recursive: true, force: true });
  assert.equal(r.body.ok, false);
  assert.equal(r.body.code, 'KEY_RESTORE_FAILED');
  assert.ok(!JSON.stringify(r).includes(FAKE));
});

await test('a key that is not saved after a clean undo keeps KEY_NOT_SAVED', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'nativ-key-clean-'));
  const r = await handleProviderKey(root, { provider: 'openai-api', key: FAKE }, deps(false, []));
  fs.rmSync(root, { recursive: true, force: true });
  assert.equal(r.body.code, 'KEY_NOT_SAVED');
});

if (failures) {
  console.error(`${failures} failed`);
  process.exit(1);
}
console.log('all passed');
