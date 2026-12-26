import './helpers/test-home.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { completeWithChain, ProviderError } from '../dist/providers/index.js';

// A plain Error carrying a key-like marker in every place a raw error can keep text.
const MARKER = 'nativ-test-marker-7f3a9c';

function plainErrorWithMarker() {
  const cause = new Error(`cause ${MARKER}`);
  const err = new Error(`header x-api-key: ${MARKER}`, { cause });
  err.stack = `Error: header x-api-key: ${MARKER}\n    at fake (${MARKER})`;
  return err;
}

function captureStderr(run) {
  const chunks = [];
  const original = process.stderr.write;
  process.stderr.write = (chunk) => {
    chunks.push(String(chunk));
    return true;
  };
  return run().finally(() => {
    process.stderr.write = original;
  }).then((result) => ({ result, stderr: chunks.join('') }));
}

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'nativ-provider-error-text-'));
const deps = {
  hasBinary: () => true,
  spawn: async () => {
    throw plainErrorWithMarker();
  },
  sleep: async () => {},
};

const { result, stderr } = await captureStderr(() =>
  completeWithChain('triage', root, { prompt: 'p' }, { provider: 'claude-cli', config: {}, deps })
    .then(() => null, (err) => err),
);

assert.ok(result instanceof ProviderError, 'the registry throws a ProviderError');
assert.equal(result.code, 'BAD_RESPONSE', 'the error code is kept');
assert.match(result.message, /claude-cli/, 'the fixed text names the provider');

const surfaces = [result.message, result.stack ?? '', String(result.cause ?? ''), stderr];
for (const surface of surfaces) {
  assert.ok(!surface.includes(MARKER), 'the marker never leaves the registry or reaches stderr');
}

fs.rmSync(root, { recursive: true, force: true });
console.log('provider error text: raw error text never leaves the registry');
