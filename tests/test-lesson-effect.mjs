import assert from 'node:assert/strict';
import {
  newEffect, recordDelivery, expireReason, UNKNOWN_BASELINE,
} from '../src/core/lessons/effect.ts';
import { firstTryRate } from '../src/core/scorecard/fold.ts';
import { learningsDelivered } from '../src/commands/task/task-query.ts';

const DAY = 86400000;
const t0 = '2026-01-01T00:00:00.000Z';
const now0 = Date.parse(t0);
const measured = (rate) => ({ rate, tasks: 10 });
const deliver = (e, passes) => {
  let out = e;
  for (let i = 0; i < 10; i += 1) out = recordDelivery(out, i < passes, t0);
  return out;
};

let e = newEffect(measured(0.5), t0);
for (let i = 0; i < 10; i += 1) e = recordDelivery(e, i < 8, t0);
assert.equal(e.deliveries, 10);
assert.equal(e.firstTryWith, 0.8);
assert.equal(e.baselineTasks, 10);
assert.equal(expireReason(e, now0 + DAY), null);

const flat = deliver(newEffect(measured(0.8), t0), 8);
assert.equal(expireReason(flat, now0 + DAY), 'no-gain');

let few = newEffect(measured(0.9), t0);
few = recordDelivery(few, false, t0);
assert.equal(expireReason(few, now0 + DAY), null);
assert.equal(expireReason(few, now0 + 61 * DAY), 'stale');
assert.equal(expireReason(newEffect(measured(0.5), t0), now0 + 61 * DAY), 'stale');

// Unknown baseline: no gain can be judged, but the stale rule still applies.
const unknown = newEffect(UNKNOWN_BASELINE, t0);
assert.equal(unknown.firstTryBaseline, null);
assert.equal(unknown.baselineTasks, 0);
assert.equal(expireReason(deliver(unknown, 0), now0 + DAY), null);
assert.equal(expireReason(unknown, now0 + 61 * DAY), 'stale');

// A real 0% on enough tasks is a baseline of 0, not unknown.
const zero = newEffect({ rate: 0, tasks: 5 }, t0);
assert.equal(zero.firstTryBaseline, 0);

// Legacy lessons (no baselineTasks) and recalculated ones never expire for no gain.
const { baselineTasks: _legacy, ...legacy } = flat;
assert.equal(expireReason(legacy, now0 + DAY), null);
assert.equal(expireReason({ ...flat, recalculated: true }, now0 + DAY), null);

assert.equal(firstTryRate([]), null);
assert.equal(firstTryRate([{ firstTry: null }, { firstTry: true }, { firstTry: false }]), 0.5);
assert.deepEqual(learningsDelivered([{ id: 'a' }, { id: 'b' }]), ['a', 'b']);
console.log('lesson effect ok');
