import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { collectArtifacts, artifactKey } from '../dist/core/acceptance/journey-artifacts.js';
import { recordAttempt } from '../dist/core/acceptance/proof-store.js';

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'journey-art-home-'));
process.env.NATIV_HOME = home;
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'journey-art-root-'));
const from = fs.mkdtempSync(path.join(os.tmpdir(), 'journey-art-from-'));
const FAKE = 'fake-env-value-12345';
const SHORT_PIN = '913';
const SHORT_PASSWORD = 'Q7';
fs.writeFileSync(
  path.join(root, '.env'),
  `API_THING=${FAKE}\nUSER_PIN=${SHORT_PIN}\nDB_PASSWORD=${SHORT_PASSWORD}\nDEBUG=zz\n`,
);
const put = (name, body) => fs.writeFileSync(path.join(from, name), body);
const limits = { screenshotBytes: 100, recordingBytes: 200, logBytes: 300, totalBytes: 1000 };

put('ok.png', Buffer.alloc(50));
put('big.png', Buffer.alloc(150));
put('run.webm', Buffer.alloc(150));
put('notes.txt', 'ignored');
put('trace.zip', 'ignored');
put('requests.json', `[{"url":"/x","h":"${FAKE}","pin":"${SHORT_PIN}","pw":"${SHORT_PASSWORD}","d":"zz"}]`);
put('console.json', JSON.stringify(['x'.repeat(500)]));
const out = collectArtifacts(root, 'task-1', '2026-01-01T00:00:00Z', 'lockout', from, limits);
const files = out.artifacts.map((a) => a.file).sort();
assert.deepEqual(files, ['console.json', 'ok.png', 'requests.json', 'run.webm']);
assert.ok(out.notes.some((n) => n.startsWith('big.png dropped')));
assert.ok(out.notes.some((n) => n.startsWith('console.json cut')));
assert.ok(out.artifacts.find((a) => a.file === 'console.json').bytes <= 300);
assert.ok(out.artifacts.reduce((s, a) => s + a.bytes, 0) <= limits.totalBytes);

const stored = [];
const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).forEach((e) => {
  if (e.isDirectory()) walk(path.join(d, e.name));
  else stored.push(path.join(d, e.name));
});
walk(home);
const mine = stored.filter((f) => f.includes('proof-artifacts'));
assert.equal(mine.length, 4);
for (const f of mine.filter((x) => x.endsWith('.json'))) {
  const text = fs.readFileSync(f, 'utf8');
  assert.ok(!text.includes(FAKE), 'env value is redacted');
  assert.ok(!text.includes(SHORT_PIN), 'short PIN is redacted');
  assert.ok(!text.includes(SHORT_PASSWORD), 'short password is redacted');
}
const requests = mine.find((f) => f.endsWith('requests.json'));
const requestsText = fs.readFileSync(requests, 'utf8');
assert.ok(requestsText.includes('[redacted]'));
assert.ok(requestsText.includes('"d":"zz"'), 'short non-secret value is kept');

// total cap
const capped = collectArtifacts(root, 'task-2', 'a1', 'c', from, { ...limits, totalBytes: 60 });
assert.ok(capped.artifacts.reduce((s, a) => s + a.bytes, 0) <= 60);
assert.ok(capped.notes.some((n) => n.includes('total')));

// file count cap
const many = fs.mkdtempSync(path.join(os.tmpdir(), 'journey-art-many-'));
for (let i = 0; i < 35; i += 1) {
  fs.writeFileSync(path.join(many, `s${String(i).padStart(2, '0')}.png`), 'x');
}
assert.equal(collectArtifacts(root, 'task-3', 'a1', 'c', many, limits).artifacts.length, 30);

// pruning follows the proof file
const attempt = (i) => ({
  at: `2026-02-01T00:00:${String(i).padStart(2, '0')}Z`,
  source: 'verify',
  mode: 'warn',
  results: [],
  checks: [],
});
for (let i = 0; i < 22; i += 1) {
  collectArtifacts(root, 'task-4', attempt(i).at, 'c', many, limits);
  recordAttempt(root, 'task-4', attempt(i));
}
const dir = path.join(mine[0].split('proof-artifacts')[0], 'proof-artifacts', 'task-4');
const kept = fs.readdirSync(dir).sort();
assert.equal(kept.length, 20);
assert.ok(!kept.includes(artifactKey(attempt(0).at)));
assert.ok(kept.includes(artifactKey(attempt(21).at)));
console.log('journey artifacts ok');
