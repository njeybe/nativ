// The business report: weeks in a time zone, what finished, what is at risk, and what is missing.
import assert from 'node:assert/strict';
import { buildBusinessReport } from '../src/app/business-report.ts';
import { businessReport, weekWindow } from '../src/app/business-report-source.ts';
import { renderBusinessReport } from '../src/app/business-report-text.ts';

const NOW = new Date('2026-12-23T12:00:00Z');
const usage = (at, costUsd, model = 'claude-x') => ({
  v: 1, at, src: 'runner', kind: 'usage', lane: { id: `lane-${at}` },
  data: { model, turns: 1, input: 0, output: 0, cacheRead: 0, cacheCreation: 0, ...(costUsd === undefined ? {} : { costUsd }) },
});
const task = (taskId, at, action) => ({
  v: 1, at, src: 'cli', kind: 'task', lane: { id: 'lane-cli' }, task: { id: taskId, via: 'command' },
  data: { action },
});
const verdict = (taskId, at, result, findings = { high: 0, medium: 0, low: 0 }) => ({
  v: 1, at, src: 'cli', kind: 'verdict', lane: { id: 'lane-v' }, task: { id: taskId, via: 'command' },
  data: { result, findings },
});
const hold = (kind, ref, at) => ({
  v: 1, at, src: 'cli', kind: 'decision', lane: { id: 'lane-d' }, data: { action: 'hold', kind, ref, deciderKind: 'owner' },
});
const RISKS = { 'escalation:e1': 'high', 'lesson:l1': 'low' };

function weekSource(overrides = {}) {
  return {
    title: 'This week',
    window: weekWindow(NOW, 'UTC', 'this-week'),
    tasks: [
      { id: 'task-1', milestoneId: 'm1', status: 'completed', completedAt: '2026-12-22T10:00:00Z',
        outcome: { result: 'Pickup times show in shop time.' } },
      { id: 'task-2', milestoneId: 'm1', status: 'completed', completedAt: '2026-12-22T11:00:00Z', outcome: {} },
      { id: 'task-3', milestoneId: 'm1', status: 'completed', completedAt: '2026-12-10T10:00:00Z',
        outcome: { result: 'Last month.' } },
      { id: 'task-4', milestoneId: 'm1', status: 'blocked', outcome: { problem: 'Double discount on reload.' } },
      { id: 'task-5', milestoneId: 'm1', status: 'blocked' },
      { id: 'task-6', milestoneId: 'm1', status: 'completed', completedAt: '2026-12-22T12:00:00Z',
        outcome: { result: 'Shipping credit applies once.' } },
    ],
    events: [
      verdict('task-1', '2026-12-22T10:30:00Z', 'pass'),
      verdict('task-2', '2026-12-22T11:30:00Z', 'fail', { high: 1, medium: 0, low: 0 }),
      task('task-4', '2026-12-23T09:00:00Z', 'block'),
      usage('2026-12-22T10:00:00Z', 0.5),
      usage('2026-12-22T12:00:00Z', 0.25),
      usage('2026-12-22T13:00:00Z', undefined, ''),
      hold('escalation', 'e1', '2026-12-22T14:00:00Z'),
      hold('lesson', 'l1', '2026-12-22T15:00:00Z'),
    ],
    requests: [
      { kind: 'escalation', ref: 'e1', open: true, settledAt: null },
      { kind: 'lesson', ref: 'l1', open: true, settledAt: null },
    ],
    prunedThrough: null,
    dayOf: (at) => at.slice(0, 10),
    riskOf: (kind, ref) => RISKS[`${kind}:${ref}`] ?? null,
    now: NOW,
    ...overrides,
  };
}

// Calendar: Monday to Sunday in the given time zone.
{
  const week = weekWindow(NOW, 'UTC', 'this-week');
  assert.equal(week.from, '2026-12-21');
  assert.equal(week.to, '2026-12-23');
  assert.equal(week.fromMs, Date.parse('2026-12-21T00:00:00Z'));
  assert.equal(week.toMs, NOW.getTime());
  const last = weekWindow(NOW, 'UTC', 'last-week');
  assert.equal(last.from, '2026-12-14');
  assert.equal(last.to, '2026-12-20');
  assert.equal(last.toMs, Date.parse('2026-12-21T00:00:00Z') - 1);
  const sunday = weekWindow(new Date('2026-12-27T12:00:00Z'), 'UTC', 'this-week');
  assert.equal(sunday.from, '2026-12-21');
  // Auckland is 13 hours ahead in December, so its Monday starts on Sunday in UTC.
  const auckland = weekWindow(NOW, 'Pacific/Auckland', 'this-week');
  assert.equal(auckland.fromMs, Date.parse('2026-12-20T11:00:00Z'));
}

// Results and quality: only finished work in the period, and skipped or missing checks are not passes.
{
  const report = buildBusinessReport(weekSource());
  assert.deepEqual(report.results.map((r) => r.taskId), ['task-1', 'task-6']);
  assert.equal(report.results[0].text, 'Pickup times show in shop time.');
  assert.deepEqual(report.quality, {
    finished: 3, checked: 2, passed: 1, failed: 1, unchecked: 1, problems: { high: 1, medium: 0, low: 0 },
  });
}

// Cost: each priced record once; unpriced records are named, and the total is partial.
{
  const report = buildBusinessReport(weekSource());
  assert.deepEqual(report.cost, { usd: 0.75, pricedRecords: 2, unpricedRecords: 1 });
}

// Open risks and what is missing, named without guessing.
{
  const report = buildBusinessReport(weekSource());
  assert.deepEqual(report.openRisks, [
    { kind: 'blocked', taskId: 'task-4', text: 'Double discount on reload.' },
    { kind: 'held', taskId: null, text: 'An escalation is on hold at high risk' },
  ]);
  assert.deepEqual(report.missing, [
    'Plain description missing: 1 finished piece of work',
    'Independent check not on record: 1 finished piece of work',
    'Plain problem missing: 1 blocked piece of work',
    'Price missing: 1 AI usage record, so the cost is partial',
  ]);
  assert.equal(report.from, '2026-12-21');
  assert.equal(report.to, '2026-12-23');
}

// No usage and no price: the cost is null, never zero.
{
  const none = buildBusinessReport(weekSource({ events: [] }));
  assert.equal(none.cost.usd, null);
  assert.ok(none.missing.includes('No AI usage was recorded for this period, so no cost is known'));
  const unpriced = buildBusinessReport(weekSource({ events: [usage('2026-12-22T13:00:00Z', undefined, '')] }));
  assert.equal(unpriced.cost.usd, null);
  assert.equal(unpriced.cost.unpricedRecords, 1);
}

// Pruned history inside the period is named as a gap.
{
  const report = buildBusinessReport(weekSource({ prunedThrough: '2026-12-22T00:00:00Z' }));
  assert.ok(report.missing.some((m) => m.startsWith('Older activity records were tidied')));
}

// A milestone uses its own dates: from the first to the last finished piece of work.
{
  const report = buildBusinessReport({
    title: 'Pickup',
    window: null,
    tasks: [
      { id: 'task-7', milestoneId: 'm2', status: 'completed', completedAt: '2026-12-02T09:00:00Z',
        outcome: { result: 'Pickup works.' } },
      { id: 'task-8', milestoneId: 'm2', status: 'completed', outcome: { result: 'Undated.' } },
      { id: 'task-9', milestoneId: 'm2', status: 'completed', completedAt: '2026-12-09T09:00:00Z' },
    ],
    events: [],
    requests: [],
    prunedThrough: null,
    dayOf: (at) => at.slice(0, 10),
    riskOf: () => null,
    now: NOW,
  });
  assert.equal(report.from, '2026-12-02');
  assert.equal(report.to, '2026-12-09');
  assert.equal(report.results.length, 1);
  assert.ok(report.missing.includes('Completion date missing: 1 finished piece of work'));
  assert.ok(report.missing.includes('Plain description missing: 1 finished piece of work'));
}

// Input is checked before any plan is read.
{
  const riskOf = () => null;
  assert.match(businessReport('/nonexistent', { period: 'soon', now: NOW, timeZone: 'UTC', riskOf }).error, /period must be/);
  const zone = { period: 'this-week', now: NOW, timeZone: 'No/Zone', riskOf };
  assert.match(businessReport('/nonexistent', zone).error, /Unknown time zone/);
}

// A task blocked earlier is no open risk once the plan shows it finished this week.
{
  const report = buildBusinessReport(weekSource({
    tasks: [{ id: 'task-10', milestoneId: 'm1', status: 'completed', completedAt: '2026-12-22T16:00:00Z',
      outcome: { result: 'Fixed.' } }],
    events: [task('task-10', '2026-12-22T09:00:00Z', 'block')],
  }));
  assert.deepEqual(report.openRisks, []);
}

// A closed week reads its events; a completion dated after the block ends it, one without stays a risk.
{
  const report = buildBusinessReport(weekSource({
    title: 'Last week',
    window: weekWindow(NOW, 'UTC', 'last-week'),
    tasks: [
      { id: 'task-11', milestoneId: 'm1', status: 'completed', completedAt: '2026-12-17T10:00:00Z', outcome: {} },
      { id: 'task-12', milestoneId: 'm1', status: 'blocked', outcome: { problem: 'Still stuck.' } },
    ],
    events: [task('task-11', '2026-12-16T09:00:00Z', 'block'), task('task-12', '2026-12-16T09:30:00Z', 'block')],
  }));
  assert.deepEqual(report.openRisks, [{ kind: 'blocked', taskId: 'task-12', text: 'Still stuck.' }]);
}

// A hold whose explanation is missing or stale is named as a gap, never as a known level.
{
  const report = buildBusinessReport(weekSource({
    riskOf: () => null,
    events: [hold('escalation', 'e1', '2026-12-22T14:00:00Z')],
  }));
  assert.ok(report.missing.includes('Risk not known: 1 request on hold'));
  assert.ok(report.openRisks.every((r) => r.kind !== 'held'));
}

// A held request counts only while its stored record still waits; a settled or deleted one does not.
{
  const settled = buildBusinessReport(weekSource({
    requests: [{ kind: 'escalation', ref: 'e1', open: false, settledAt: '2026-12-22T15:00:00Z' }],
  }));
  assert.deepEqual(settled.openRisks, [{ kind: 'blocked', taskId: 'task-4', text: 'Double discount on reload.' }]);
  assert.ok(!settled.missing.some((m) => m.startsWith('Risk not known')));
  const deleted = buildBusinessReport(weekSource({ requests: [] }));
  assert.deepEqual(deleted.openRisks, [{ kind: 'blocked', taskId: 'task-4', text: 'Double discount on reload.' }]);
}

// Last week: a hold settled after the week's end counts only when the record keeps that date.
{
  const lastWeek = (requests) => buildBusinessReport(weekSource({
    title: 'Last week',
    window: weekWindow(NOW, 'UTC', 'last-week'),
    tasks: [],
    events: [hold('escalation', 'e1', '2026-12-18T10:00:00Z')],
    requests,
  }));
  const dated = lastWeek([{ kind: 'escalation', ref: 'e1', open: false, settledAt: '2026-12-23T09:00:00Z' }]);
  assert.deepEqual(dated.openRisks, [{ kind: 'held', taskId: null, text: 'An escalation is on hold at high risk' }]);
  const undated = lastWeek([{ kind: 'escalation', ref: 'e1', open: false, settledAt: null }]);
  assert.deepEqual(undated.openRisks, []);
}

// The plain text copy holds the title, dates and sections, with no technical ids.
{
  const text = renderBusinessReport(buildBusinessReport(weekSource()));
  assert.ok(text.startsWith('This week\n2026-12-21 to 2026-12-23'));
  assert.match(text, /Results\n- Pickup times show in shop time\./);
  assert.match(text, /Cost\n- About \$0\.75 across 2 priced records/);
  assert.ok(!text.includes('task-'));
}

console.log('business report tests passed');
