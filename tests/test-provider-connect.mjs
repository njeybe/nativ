import './helpers/test-home.mjs';
import './helpers/block-credential-store.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { resolveState, statePath } from '../dist/modules/state/state-paths.js';
import { connect, disconnect } from '../dist/providers/connect.js';

const KEY = 'fake-key-value-12345';
const OLD = 'old-fake-key-999';
const spawn = async () => ({ code: 0, stdout: '{"loggedIn":true} CLI-OUT', stderr: '', timedOut: false });

// Fake store: a map plus the save and lookup functions the connect code takes.
function fakeStore(initial = {}) {
  const map = new Map(Object.entries(initial));
  const saveKey = (provider, value) => {
    const previous = map.has(provider) ? map.get(provider) : null;
    map.set(provider, value);
    return { undo: () => (previous === null ? map.delete(provider) : map.set(provider, previous)) };
  };
  const keySource = (provider) => (map.has(provider) ? 'system credential store' : null);
  return { map, saveKey, keySource };
}

// Fake provider replies: one body answers both the OpenAI, Claude and Gemini model-list shapes.
const ACCEPT_BODY = JSON.stringify({ data: [{ id: 'gpt-4o' }], models: [{ name: 'models/gemini-x' }] });
const accepting = async () => new Response(ACCEPT_BODY, { status: 200 });
const replying = (status) => async () => new Response('{}', { status });
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function deps(store, extra = {}) {
  const { saveKey, keySource } = store;
  const refuse = () => false;
  return { spawn, hasBinary: () => true, env: {}, refuse, saveKey, keySource, fetch: accepting, ...extra };
}

// Records the order of provider checks and saves, so a save ahead of the check shows up.
function recorded(store, events, fetch) {
  return deps(store, {
    fetch: (...args) => {
      events.push('check');
      return fetch(...args);
    },
    saveKey: (provider, value) => {
      events.push('save');
      return store.saveKey(provider, value);
    },
  });
}

function storeError(code) {
  const err = new Error('fixed');
  err.code = code;
  return err;
}

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'nativ-connect-'));

const s1 = fakeStore();
const refused = await connect(root, 'openai-api', { apiKey: KEY }, deps(s1, { refuse: () => true }));
assert.equal(refused.state, 'failed');
assert.equal(s1.map.size, 0);

const ok = await connect(root, 'openai-api', { apiKey: KEY }, deps(s1));
assert.equal(ok.state, 'connected');
assert.equal(ok.access.state, 'connected');
assert.equal(s1.map.get('openai-api'), KEY);
assert.ok(Array.isArray(ok.models));
assert.ok(!JSON.stringify(ok).includes(KEY));
assert.ok(!fs.existsSync(path.join(root, '.env')));

const noKey = await connect(root, 'claude-api', {}, deps(fakeStore()));
assert.equal(noKey.state, 'failed');
assert.deepEqual(noKey.models, []);

const cli = await connect(root, 'claude-cli', {}, deps(fakeStore()));
assert.equal(cli.state, 'connected');
assert.ok(!JSON.stringify(cli).includes('CLI-OUT'));

// Store unavailable: failed with the reason and the variable, no plain file.
const root2 = fs.mkdtempSync(path.join(os.tmpdir(), 'nativ-connect-down-'));
const down = deps(fakeStore(), {
  saveKey: () => {
    throw storeError('CREDENTIAL_STORE_UNAVAILABLE');
  },
});
const unavailable = await connect(root2, 'openai-api', { apiKey: KEY }, down);
assert.equal(unavailable.state, 'failed');
assert.equal(unavailable.code, 'CREDENTIAL_STORE_UNAVAILABLE');
assert.match(unavailable.reason, /CREDENTIAL_STORE_UNAVAILABLE/);
assert.match(unavailable.reason, /NATIV_OPENAI_API_KEY/);
assert.ok(!JSON.stringify(unavailable).includes(KEY));
assert.deepEqual(fs.readdirSync(root2), []);

const invalid = deps(fakeStore(), {
  saveKey: () => {
    throw storeError('CREDENTIAL_STORE_INVALID');
  },
});
const bad = await connect(root2, 'gemini-api', { apiKey: 'fake-key-invalid-store' }, invalid);
assert.equal(bad.state, 'failed');
assert.match(bad.reason, /CREDENTIAL_STORE_INVALID/);
assert.ok(!JSON.stringify(bad).includes('fake-key-invalid-store'));

// Failed connect restores the previous stored key and the cache.
const root3 = fs.mkdtempSync(path.join(os.tmpdir(), 'nativ-connect-fail-'));
fs.mkdirSync(path.join(root3, '.ai'));
const cacheFile = statePath(resolveState(root3), 'providerState');
fs.mkdirSync(path.dirname(cacheFile));
fs.writeFileSync(cacheFile, '{"keep":true}');
const s3 = fakeStore({ 'openai-api': OLD });
const never = () => null;
const failed = await connect(root3, 'openai-api', { apiKey: KEY }, deps(s3, { keySource: never }));
assert.equal(failed.state, 'failed');
assert.equal(s3.map.get('openai-api'), OLD);
assert.equal(fs.readFileSync(cacheFile, 'utf8'), '{"keep":true}');
assert.ok(!JSON.stringify(failed).includes(KEY) && !JSON.stringify(failed).includes(OLD));
assert.ok(!fs.existsSync(path.join(root3, '.env')));

fs.rmSync(cacheFile);
const s4 = fakeStore();
await connect(root3, 'openai-api', { apiKey: KEY }, deps(s4, { keySource: never }));
assert.equal(s4.map.size, 0);
assert.ok(!fs.existsSync(cacheFile));

// A check that throws after the save puts the previous key and the cache back.
const root5 = fs.mkdtempSync(path.join(os.tmpdir(), 'nativ-connect-throw-'));
fs.mkdirSync(path.join(root5, '.ai'));
const cache5 = statePath(resolveState(root5), 'providerState');
fs.mkdirSync(path.dirname(cache5));
fs.writeFileSync(cache5, '{"keep":true}');
const s5 = fakeStore({ 'openai-api': OLD });
const boom = () => {
  fs.writeFileSync(cache5, '{"half":true}');
  throw new Error(`lookup failed ${KEY} ${OLD}`);
};
const crashed = await connect(root5, 'openai-api', { apiKey: KEY }, deps(s5, { keySource: boom }));
assert.equal(crashed.state, 'failed');
assert.equal(crashed.code, 'KEY_NOT_SAVED');
assert.ok(crashed.reason);
assert.equal(s5.map.get('openai-api'), OLD);
assert.equal(fs.readFileSync(cache5, 'utf8'), '{"keep":true}');
const text5 = JSON.stringify(crashed);
assert.ok(!text5.includes(KEY) && !text5.includes(OLD) && !text5.includes('lookup failed'));
assert.equal(crashed.checkError, 'Error');

// A check error with a code reports the code, never the message that carries the key.
const s8 = fakeStore({ 'openai-api': OLD });
const coded = () => {
  throw Object.assign(new Error(`lookup failed ${KEY}`), { code: 'ECONNRESET' });
};
const codedCheck = await connect(root5, 'openai-api', { apiKey: KEY }, deps(s8, { keySource: coded }));
assert.equal(codedCheck.code, 'KEY_NOT_SAVED');
assert.equal(codedCheck.checkError, 'ECONNRESET');
assert.ok(!JSON.stringify(codedCheck).includes(KEY));
assert.equal(s8.map.get('openai-api'), OLD);

// An undo that throws still restores the cache and says the key may not be back.
const s6 = fakeStore({ 'openai-api': OLD });
const brokenUndo = (provider, value) => {
  s6.saveKey(provider, value);
  return {
    undo: () => {
      throw new Error(`undo failed ${KEY}`);
    },
  };
};
const noUndo = await connect(root5, 'openai-api', { apiKey: KEY }, deps(s6, { saveKey: brokenUndo, keySource: boom }));
assert.equal(noUndo.state, 'failed');
assert.match(noUndo.reason, /may not be back/);
assert.equal(fs.readFileSync(cache5, 'utf8'), '{"keep":true}');
const text6 = JSON.stringify(noUndo);
assert.ok(!text6.includes(KEY) && !text6.includes('undo failed'));

// Same when the check simply reports not connected.
const s7 = fakeStore({ 'openai-api': OLD });
const noUndo2 = await connect(root5, 'openai-api', { apiKey: KEY }, deps(s7, { saveKey: (p, v) => {
  s7.saveKey(p, v);
  return { undo: () => { throw new Error('x'); } };
}, keySource: never }));
assert.equal(noUndo2.state, 'failed');
assert.match(noUndo2.reason, /may not be back/);

// The provider decides first: a refused, rate-limited or unreachable key is never saved.
const verdicts = [
  ['rejected', replying(401), 'KEY_REJECTED'],
  ['rate-limited', replying(429), 'KEY_RATE_LIMITED'],
  ['server error', replying(500), 'KEY_UNREACHABLE'],
  ['network down', async () => { throw new TypeError('fake network'); }, 'KEY_UNREACHABLE'],
];
const NEW = 'fake-new-key-777';
for (const [label, fetch, code] of verdicts) {
  const store = fakeStore({ 'openai-api': OLD });
  const events = [];
  const result = await connect(root5, 'openai-api', { apiKey: NEW }, recorded(store, events, fetch));
  assert.equal(result.state, 'failed', label);
  assert.equal(result.code, code, label);
  assert.equal(result.checkError, undefined, `${label} is a refused key, not a failed check`);
  assert.deepEqual(events, ['check'], `${label} is checked and never saved`);
  assert.equal(store.map.get('openai-api'), OLD, `${label} kept the saved key`);
  const text = JSON.stringify(result);
  assert.ok(!text.includes(NEW) && !text.includes(OLD) && !text.includes('fake network'), label);
}

// An accepted key is checked first and saved exactly once.
const acceptedEvents = [];
const acceptedStore = fakeStore();
const acceptedDeps = recorded(acceptedStore, acceptedEvents, accepting);
const acceptedResult = await connect(root5, 'openai-api', { apiKey: NEW }, acceptedDeps);
assert.equal(acceptedResult.state, 'connected');
assert.equal(acceptedEvents.filter((event) => event === 'save').length, 1);
assert.ok(acceptedEvents.indexOf('check') < acceptedEvents.indexOf('save'));

// A slow provider past the limit is unreachable; one inside the limit is accepted.
const slowStore = fakeStore({ 'openai-api': OLD });
const slow = await connect(root5, 'openai-api', { apiKey: NEW }, deps(slowStore, {
  fetch: () => new Promise(() => {}),
  keyCheckMs: 50,
}));
assert.equal(slow.code, 'KEY_UNREACHABLE');
assert.equal(slowStore.map.get('openai-api'), OLD);
const patient = fakeStore();
const inTime = await connect(root5, 'openai-api', { apiKey: NEW }, deps(patient, {
  fetch: async () => {
    await sleep(30);
    return accepting();
  },
  keyCheckMs: 1000,
}));
assert.equal(inTime.state, 'connected');
assert.equal(patient.map.get('openai-api'), NEW);

// An answer or a rejection that arrives after the limit stays unreachable and raises nothing.
const { checkTypedKey } = await import('../dist/providers/key-check.js');
const unhandled = [];
const onUnhandled = (reason) => unhandled.push(reason);
process.on('unhandledRejection', onUnhandled);
const lateAnswer = await checkTypedKey(root5, 'openai-api', NEW, {
  fetch: async () => {
    await sleep(60);
    return accepting();
  },
  keyCheckMs: 20,
});
assert.equal(lateAnswer, 'unreachable');
const lateRejection = await checkTypedKey(root5, 'openai-api', NEW, {
  fetch: async () => {
    await sleep(60);
    throw new TypeError('fake network');
  },
  keyCheckMs: 20,
});
assert.equal(lateRejection, 'unreachable');
await sleep(120);
process.off('unhandledRejection', onUnhandled);
assert.deepEqual(unhandled, []);

// Bad characters and length are refused before any call; the value is never echoed.
let providerCalls = 0;
const countingFetch = async () => {
  providerCalls++;
  return accepting();
};
const badKeys = ['has space inside', 'tab\there', 'ctrl\u0007char', 'ключ-non-ascii', 'x'.repeat(513)];
let saveCalls = 0;
for (const value of badKeys) {
  const store = fakeStore();
  const saveKey = (provider, saved) => {
    saveCalls++;
    return store.saveKey(provider, saved);
  };
  const result = await connect(root5, 'openai-api', { apiKey: value }, deps(store, { fetch: countingFetch, saveKey }));
  assert.equal(result.code, 'KEY_INVALID_FORMAT');
  assert.equal(store.map.size, 0);
  assert.ok(!JSON.stringify(result).includes(value));
}
assert.equal(providerCalls, 0);
assert.equal(saveCalls, 0);
const trimmed = fakeStore();
const padded = await connect(root5, 'openai-api', { apiKey: '  fake-trimmed-key-1  ' }, deps(trimmed));
assert.equal(padded.state, 'connected');
assert.equal(trimmed.map.get('openai-api'), 'fake-trimmed-key-1');

// A NATIV_ variable in the environment wins: the save is refused and the variable is named.
const envStore = fakeStore();
const fromEnv = await connect(root5, 'openai-api', { apiKey: NEW }, deps(envStore, {
  env: { NATIV_OPENAI_API_KEY: 'fake-env-value' },
}));
assert.equal(fromEnv.code, 'KEY_FROM_ENVIRONMENT');
assert.match(fromEnv.reason, /NATIV_OPENAI_API_KEY/);
assert.equal(envStore.map.size, 0);
assert.equal(providerCalls, 0);

// Two overlapping saves for one provider: the second is refused while the first runs.
let release;
const gate = new Promise((resolve) => {
  release = resolve;
});
const gated = async () => {
  await gate;
  return accepting();
};
const overlapStore = fakeStore();
const first = connect(root5, 'openai-api', { apiKey: NEW }, deps(overlapStore, { fetch: gated }));
const second = await connect(root5, 'openai-api', { apiKey: 'fake-second-key-2' }, deps(overlapStore));
assert.equal(second.code, 'KEY_CHANGE_RUNNING');
// A removal during the save is refused and deletes nothing, so the saved key is the new one.
let deletedDuringSave = false;
const removed = await disconnect(root5, 'openai-api', {
  ...deps(overlapStore),
  deleteKey: () => {
    deletedDuringSave = true;
    return true;
  },
});
assert.equal(removed.code, 'KEY_CHANGE_RUNNING');
assert.equal(deletedDuringSave, false);
release();
assert.equal((await first).state, 'connected');
assert.equal(overlapStore.map.get('openai-api'), NEW);
const later = await connect(root5, 'openai-api', { apiKey: 'fake-third-key-3' }, deps(overlapStore));
assert.equal(later.state, 'connected');

// A store failure on removal carries its code as a value, not parsed from the message.
const unavailableRemoval = await disconnect(root5, 'openai-api', {
  ...deps(overlapStore),
  deleteKey: () => {
    throw storeError('CREDENTIAL_STORE_UNAVAILABLE');
  },
});
assert.equal(unavailableRemoval.ok, false);
assert.equal(unavailableRemoval.code, 'CREDENTIAL_STORE_UNAVAILABLE');
assert.match(unavailableRemoval.message, /NATIV_OPENAI_API_KEY/);

// The cache snapshot and restore pair, with and without an existing file.
const { snapshotAccessCache, restoreAccessCache } = await import('../dist/providers/access.js');
const root7 = fs.mkdtempSync(path.join(os.tmpdir(), 'nativ-connect-snap-'));
fs.mkdirSync(path.join(root7, '.ai'));
const cache7 = statePath(resolveState(root7), 'providerState');
assert.equal(snapshotAccessCache(root7), null);
restoreAccessCache(root7, null);
assert.ok(!fs.existsSync(cache7));
fs.mkdirSync(path.dirname(cache7));
fs.writeFileSync(cache7, '{"keep":true}');
const snap7 = snapshotAccessCache(root7);
fs.writeFileSync(cache7, '{"changed":true}');
restoreAccessCache(root7, snap7);
assert.equal(fs.readFileSync(cache7, 'utf8'), '{"keep":true}');
restoreAccessCache(root7, null);
assert.ok(!fs.existsSync(cache7));
fs.rmSync(path.dirname(cache7), { recursive: true });
restoreAccessCache(root7, Buffer.from('{"a":1}'));
assert.equal(fs.readFileSync(cache7, 'utf8'), '{"a":1}');
console.log('provider connect ok');
