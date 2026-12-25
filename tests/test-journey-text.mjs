// A failed journey shows its step, the screenshot path and the next step; other text is unchanged.
import assert from 'node:assert/strict';
import { acceptanceText } from '../dist/core/acceptance/text.js';

const base = {
  mode: 'warn',
  at: '2026-12-21T09:00:00Z',
  fingerprints: {},
  counts: { required: 1, verified: 0 },
};
const criterion = (outcome) => ({
  id: 'AC-03',
  text: 'Lock the account after five failed attempts',
  outcome,
  reason: 'journey lockout: expected text "Your account is locked" (step: expect text)',
  next: 'Make the fifth wrong password lock the account.',
  checks: ['lockout'],
  cases: [],
});
const summary = (artifacts) => ({
  name: 'lockout', exitCode: 1, durationMs: 5, passed: 0, failed: 1, skipped: 0, summary: '', artifacts,
});
const shot = { check: 'lockout', kind: 'screenshot', file: 'failure-1.png', bytes: 10 };
const log = { check: 'lockout', kind: 'console', file: 'console.json', bytes: 10 };

const withShot = { ...base, results: [criterion('failed')], checks: [summary([log, shot])] };
const text = acceptanceText(withShot, 'task-1');
assert.equal(text, [
  'Acceptance: 0 of 1 required criteria verified',
  'AC-03  failed   Lock the account after five failed attempts.',
  '       journey lockout: expected text "Your account is locked" (step: expect text)',
  '       Screenshot: proof-artifacts/task-1/2026-12-21T09_00_00Z/lockout/failure-1.png',
  '       Next: Make the fifth wrong password lock the account.',
].join('\n'));

const missing = { ...withShot, results: [criterion('missing')] };
assert.match(acceptanceText(missing, 'task-1'), /Screenshot: /);

const none = { ...base, results: [criterion('failed')], checks: [summary(undefined)] };
const noLog = { ...base, results: [criterion('failed')], checks: [summary([log])] };
const plain = acceptanceText(none, 'task-1');
assert.ok(!plain.includes('Screenshot'));
assert.equal(acceptanceText(noLog, 'task-1'), plain);
assert.equal(acceptanceText(withShot), plain);

const stale = { ...withShot, results: [criterion('stale')] };
assert.ok(!acceptanceText(stale, 'task-1').includes('Screenshot'));
console.log('journey text ok');
