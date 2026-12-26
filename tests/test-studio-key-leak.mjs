// Studio key changes end to end: the host, and a Core whose real key handler runs with a fake
// provider and a fake store. The marker key and the code must stay out of every reply, stream and file.
import './helpers/test-home.mjs';
import './helpers/block-credential-store.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fixture } from '../studio/tests/fixture.ts';
import { STUDIO_CLIENT } from '../studio/src/live/contract.ts';
import { resolveState } from '../dist/modules/state/state-paths.js';
import { HttpError } from '../dist/server/http-utils.js';
import { handleProviderDisconnect, handleProviderKey } from '../dist/server/routes/connect-routes.js';

const MARKER = 'fake-key-leak-marker-91';
const ACCEPT = JSON.stringify({ data: [{ id: 'gpt-4o' }], models: [{ name: 'models/gemini-x' }] });
const accepting = async () => new Response(ACCEPT, { status: 200 });
const replying = (status) => async () => new Response('{}', { status });
const unreachable = async () => {
  throw new TypeError('fetch failed');
};

// Fake store: a map plus the save, lookup and delete functions the connect code takes.
function fakeStore(saveError) {
  const map = new Map();
  const saveKey = (provider, value) => {
    if (saveError) throw Object.assign(new Error('fixed'), { code: saveError });
    const previous = map.get(provider) ?? null;
    map.set(provider, value);
    return { undo: () => (previous === null ? map.delete(provider) : map.set(provider, previous)) };
  };
  const keySource = (provider) => (map.has(provider) ? 'system credential store' : null);
  return { map, saveKey, keySource, deleteKey: (provider) => map.delete(provider) };
}

// Core's pipeline envelope, as the real routes send it: { ok: false, error, code } on a failure.
function coreKeyRoute(root, deps) {
  return async (route, input) => {
    try {
      const handler = route === 'providers/key' ? handleProviderKey : handleProviderDisconnect;
      const reply = await handler(root, input, deps);
      return { status: reply.status, body: reply.body };
    } catch (err) {
      if (!(err instanceof HttpError)) throw err;
      return { status: err.status, body: { ok: false, code: err.code, error: err.message } };
    }
  };
}

function filesUnder(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    return entry.isDirectory() ? filesUnder(full) : [full];
  });
}

// Keeps what the process writes while a scenario runs, so the test can read it afterwards.
function captureOutput() {
  const chunks = [];
  const restore = [process.stdout, process.stderr].map((stream) => {
    const write = stream.write;
    stream.write = (chunk) => {
      chunks.push(String(chunk));
      return true;
    };
    return () => {
      stream.write = write;
    };
  });
  return { chunks, restore: () => restore.forEach((undo) => undo()) };
}

const scenarios = [
  { name: 'a key is accepted and saved, then removed', fetch: accepting, remove: true },
  { name: 'the provider rejects the key', fetch: replying(401) },
  { name: 'the provider rate-limits the check', fetch: replying(429) },
  { name: 'the provider cannot be reached', fetch: unreachable },
  { name: 'the credential store is unavailable', fetch: accepting, saveError: 'CREDENTIAL_STORE_UNAVAILABLE' },
];

async function runScenario(scenario) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'nativ-key-leak-'));
  fs.mkdirSync(path.join(root, '.ai'));
  const store = fakeStore(scenario.saveError);
  const deps = {
    env: {},
    refuse: () => false,
    fetch: scenario.fetch,
    saveKey: store.saveKey,
    keySource: store.keySource,
    deleteKey: store.deleteKey,
  };
  const f = await fixture({ keyRoute: coreKeyRoute(root, deps) });
  const output = captureOutput();
  try {
    const grant = await fetch(f.issueLink(true), { redirect: 'manual' });
    const cookie = grant.headers.get('set-cookie').split(';')[0];
    const call = async (method, route, payload) => {
      const response = await fetch(f.address + '/api/' + route, {
        method,
        headers: {
          origin: f.address,
          'Content-Type': 'application/json',
          'X-Studio': '1',
          'X-Studio-Client': String(STUDIO_CLIENT),
          cookie,
        },
        body: payload === undefined ? undefined : JSON.stringify(payload),
      });
      return { status: response.status, text: await response.text() };
    };
    const codeFor = async (action) => {
      const requested = await call('POST', 'providers/code', { action, provider: 'claude-api' })
      assert.equal(requested.status, 200);
      return f.state.terminal.at(-1).match(/: (\d{6}) \(valid/)[1];
    };
    const replies = [];
    const code = await codeFor('save');
    const saved = await call('POST', 'providers/key', { provider: 'claude-api', key: MARKER, code });
    replies.push(saved.text);
    if (scenario.remove) {
      f.state.clock += 5_000;
      const removeCode = await codeFor('remove');
      const removed = await call('POST', 'providers/remove', { provider: 'claude-api', code: removeCode });
      assert.equal(removed.status, 200);
      replies.push(removed.text);
    }
    const snapshot = await call('GET', 'snapshot');
    replies.push(snapshot.text);
    assert.equal(f.state.terminal.filter((line) => line.includes(code)).length, 1);
    assert.equal(f.state.terminal.length, scenario.remove ? 2 : 1);

    const streams = output.chunks.join('');
    const location = resolveState(root);
    const folders = [root, location.stateDir, location.settingsDir];
    const files = folders.flatMap(filesUnder).map((file) => fs.readFileSync(file, 'utf8'));
    assert.equal(streams.includes(MARKER), false, 'stdout or stderr');
    assert.equal(streams.includes(code), false, 'stdout or stderr carries the code');
    for (const text of replies) {
      assert.equal(text.includes(MARKER), false, 'a reply');
      assert.equal(text.includes(code), false, 'a reply carries the code');
    }
    assert.equal(files.some((text) => text.includes(MARKER)), false, 'a file under the state folder');
  } finally {
    output.restore();
    f.close();
  }
}

let failures = 0;
for (const scenario of scenarios) {
  try {
    await runScenario(scenario);
    console.log(`  ok  ${scenario.name}`);
  } catch (err) {
    failures++;
    console.error(`  FAIL ${scenario.name}\n${err.stack ?? err}`);
  }
}
if (failures) {
  console.error(`${failures} studio key leak check(s) failed`);
  process.exit(1);
}
console.log('studio key leak checks passed');
