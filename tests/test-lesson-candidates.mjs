import assert from 'node:assert/strict';
import { mkdtempSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  loadCandidates, saveCandidates, addEvidence, rejectCandidate, expireCandidates,
  MAX_OPEN, MAX_EVIDENCE,
} from '../src/core/lessons/candidates.ts';

const DAY = 86400000;
const t0 = Date.parse('2026-01-01T00:00:00Z');
const sig = { kind: 'verify', area: 'src/core', role: 'backend', codes: ['TS1'] };
let store = loadCandidates(join(mkdtempSync(join(tmpdir(), 'lc-')), 'none.json'));
assert.deepEqual(store, { candidates: [], rejected: {} });

store = addEvidence(store, sig, { taskId: 't1', eventId: 'e1' }, t0);
store = addEvidence(store, sig, { taskId: 't2', eventId: 'e2' }, t0 + DAY);
assert.equal(store.candidates.length, 1);
assert.equal(store.candidates[0].evidence.length, 2);
assert.equal(store.candidates[0].status, 'open');

for (let i = 0; i < 15; i++) {
  store = addEvidence(store, sig, { taskId: `x${i}`, eventId: `y${i}` }, t0 + DAY);
}
assert.equal(store.candidates[0].evidence.length, MAX_EVIDENCE);
assert.equal(MAX_EVIDENCE, 10);

for (let i = 0; i < 60; i++) {
  store = addEvidence(store, { ...sig, area: `a/${i}` }, { taskId: 't', eventId: 'e' }, t0);
}
assert.equal(store.candidates.filter((c) => c.status === 'open').length, MAX_OPEN);
assert.equal(MAX_OPEN, 50);

const fp = store.candidates[0].fingerprint;
store = rejectCandidate(store, fp, t0);
assert.equal(store.candidates.find((c) => c.fingerprint === fp).status, 'rejected');
const before = store.candidates.length;
store = addEvidence(store, sig, { taskId: 'n', eventId: 'n' }, t0 + 89 * DAY);
assert.equal(store.candidates.length, before);
store = addEvidence(store, sig, { taskId: 'n', eventId: 'n' }, t0 + 91 * DAY);
assert.equal(store.candidates.filter((c) => c.fingerprint === fp && c.status === 'open').length, 1);

store = expireCandidates(store, t0 + 31 * DAY);
assert.ok(store.candidates.some((c) => c.status === 'expired'));
assert.equal(store.candidates.filter((c) => c.fingerprint === fp && c.status === 'open').length, 1);

const file = join(mkdtempSync(join(tmpdir(), 'lc-')), 'lesson_candidates.json');
saveCandidates(file, store);
assert.ok(existsSync(file));
assert.deepEqual(loadCandidates(file), store);
// Evidence for a drafted fingerprint joins it; no second candidate appears.
const sig2 = { kind: 'verify', area: 'src/drafted', role: 'backend', codes: [] };
let ds = addEvidence({ candidates: [], rejected: {} }, sig2, { taskId: 'a', eventId: '1' }, t0);
ds = { ...ds, candidates: ds.candidates.map((c) => ({ ...c, status: 'drafted', learningId: 'learn-9' })) };
ds = addEvidence(ds, sig2, { taskId: 'b', eventId: '2' }, t0 + DAY);
assert.equal(ds.candidates.length, 1);
assert.equal(ds.candidates[0].status, 'drafted');
assert.equal(ds.candidates[0].learningId, 'learn-9');
assert.equal(ds.candidates[0].evidence.length, 2);

// A store with duplicate ids loads as one candidate per id.
const dup = (status, n) => ({
  ...ds.candidates[0], status, evidence: [{ taskId: 't' + n, eventId: 'e' + n }],
});
const dupFile = join(mkdtempSync(join(tmpdir(), 'lc-')), 'dup.json');
const copies = Array.from({ length: 12 }, (_, i) => ({ ...dup('open', i + 10), learningId: undefined }));
saveCandidates(dupFile, { rejected: {}, candidates: [copies[0], dup('drafted', 1), ...copies.slice(1)] });
const healed = loadCandidates(dupFile);
assert.equal(healed.candidates.length, 1);
assert.equal(healed.candidates[0].status, 'drafted');
assert.equal(healed.candidates[0].learningId, 'learn-9');
assert.equal(healed.candidates[0].evidence.length, MAX_EVIDENCE);
console.log('lesson candidates ok');
