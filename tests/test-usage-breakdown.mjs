// The usage breakdown: cost records by day, model and role, a missing price is null, and each total is the same sum.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { breakdownWindow, calendarDayOf, usageBreakdown } from '../src/app/usage-breakdown.ts';

const NOW = new Date('2026-12-23T12:00:00Z');

function usage(at, { lane = 'l1', role, model = 'm1', input = 100, output = 10, costUsd } = {}) {
  return {
    v: 1, at, src: 'runner', kind: 'usage',
    lane: role ? { id: lane, role } : { id: lane },
    data: {
      model, turns: 1, input, output, cacheRead: 50, cacheCreation: 0,
      ...(costUsd === undefined ? {} : { costUsd }),
    },
  };
}

const EVENTS = [
  usage('2026-12-22T10:00:00Z', { role: 'builder', costUsd: 0.5 }),
  usage('2026-12-22T12:00:00Z', { role: 'builder', input: 50, output: 5, costUsd: 0.25 }),
  usage('2026-12-22T13:00:00Z', { lane: 'l2', model: '', input: 30, output: 3 }),
  usage('2026-12-23T01:00:00Z', { lane: 'l3', role: 'reviewer', model: 'm2', costUsd: 0.1 }),
  usage('2026-12-10T10:00:00Z', { role: 'builder', costUsd: 9 }),
];

function breakdownOf(events, period = 'this-week', timeZone = 'UTC') {
  const window = breakdownWindow(NOW, timeZone, period);
  return usageBreakdown({ period, window, events, timeZone });
}

const sum = (rows, key) => rows.reduce((acc, row) => acc + (row[key] ?? 0), 0);

test('the windows are the business report week and the last 30 calendar days', () => {
  assert.deepEqual(breakdownWindow(NOW, 'UTC', 'this-week'), { from: '2026-12-21', to: '2026-12-23' });
  assert.deepEqual(breakdownWindow(NOW, 'UTC', 'last-week'), { from: '2026-12-14', to: '2026-12-20' });
  assert.deepEqual(breakdownWindow(NOW, 'UTC', 'last-30-days'), { from: '2026-11-24', to: '2026-12-23' });
});

test('a record is dated by its day in the time zone', () => {
  assert.equal(calendarDayOf('2026-12-22T23:30:00Z', 'UTC'), '2026-12-22');
  assert.equal(calendarDayOf('2026-12-22T23:30:00Z', 'Asia/Manila'), '2026-12-23');
});

test('records outside the window are left out, and each record counts once', () => {
  const b = breakdownOf(EVENTS);
  assert.equal(b.total.records, 4);
  assert.equal(b.total.inputTokens, 280);
  assert.equal(b.total.outputTokens, 28);
  assert.equal(b.total.unpricedRecords, 1);
  assert.ok(Math.abs(b.total.estimateUsd - 0.85) < 1e-9);
});

test('days, models and roles each sum to the same total', () => {
  const b = breakdownOf(EVENTS);
  for (const rows of [b.days, b.models, b.roles]) {
    assert.equal(sum(rows, 'records'), b.total.records);
    assert.equal(sum(rows, 'inputTokens'), b.total.inputTokens);
    assert.equal(sum(rows, 'outputTokens'), b.total.outputTokens);
    assert.equal(sum(rows, 'unpricedRecords'), b.total.unpricedRecords);
    assert.ok(Math.abs(sum(rows, 'estimateUsd') - b.total.estimateUsd) < 1e-9);
  }
});

test('a record without a price gives a null estimate, never zero', () => {
  const b = breakdownOf(EVENTS);
  const unpricedModel = b.models.find((row) => row.model === null);
  assert.equal(unpricedModel.estimateUsd, null);
  assert.equal(unpricedModel.unpricedRecords, 1);
  const unpricedRole = b.roles.find((row) => row.role === null);
  assert.equal(unpricedRole.estimateUsd, null);
  assert.equal(b.days.find((row) => row.day === '2026-12-22').unpricedRecords, 1);
});

test('a record with no model or role is listed as not recorded', () => {
  const b = breakdownOf(EVENTS);
  assert.deepEqual(b.roles.map((row) => row.role), ['builder', 'reviewer', null]);
  assert.deepEqual(b.models.map((row) => row.model), ['m1', 'm2', null]);
});

test('days are in order, and each day sums its own records', () => {
  const b = breakdownOf(EVENTS);
  assert.deepEqual(b.days.map((row) => row.day), ['2026-12-22', '2026-12-23']);
  assert.equal(b.days[0].records, 3);
  assert.equal(b.days[0].estimateUsd, 0.75);
});

test('a row whose records all lack a price has a null estimate', () => {
  const events = [usage('2026-12-22T10:00:00Z', { model: '' })];
  const b = breakdownOf(events);
  assert.equal(b.total.estimateUsd, null);
  assert.equal(b.total.unpricedRecords, 1);
});

test('no records give empty rows and a null estimate', () => {
  const b = breakdownOf([]);
  assert.deepEqual(b.days, []);
  assert.deepEqual(b.models, []);
  assert.deepEqual(b.roles, []);
  assert.equal(b.total.records, 0);
  assert.equal(b.total.estimateUsd, null);
});

test('the last 30 days include a record from the first day of the window', () => {
  const events = [usage('2026-11-24T09:00:00Z', { costUsd: 2 }), usage('2026-11-23T09:00:00Z', { costUsd: 4 })];
  const b = breakdownOf(events, 'last-30-days');
  assert.equal(b.total.records, 1);
  assert.equal(b.total.estimateUsd, 2);
  assert.equal(b.period, 'last-30-days');
});
