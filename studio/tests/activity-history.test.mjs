import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  agentNames,
  buckets,
  countByAgent,
  inBucket,
  mergeHistory,
  narrow,
  sameDay,
  tone,
} from '../src/live/activity/history.ts'

const minute = 60000
const at = 5_000 * minute

const snapshot = {
  tasks: [{ id: 'task-1', title: 'Build the chart' }],
  lanes: [{ id: 'lane-a', role: 'worker', started: at - 20 * minute, updated: at - 1 * minute }],
  past: [],
  events: [
    { at: at - 1 * minute, role: 'worker', task: 'task-1', label: 'Check failed', state: 'Blocked' },
    { at: at - 6 * minute, role: 'worker', task: null, label: 'Run started', state: 'Running' },
    { at: at - 40 * minute, role: 'main', task: 'task-1', label: 'Task blocked', state: 'Blocked' },
  ],
  verdicts: [
    { at: at - 2 * minute, task: 'task-1', criterion: 'AC-1', result: 'fail', actor: 'qa-tester' },
    { at: at - 3 * minute, task: 'task-1', criterion: 'AC-2', result: 'pass', actor: null },
  ],
}

test('events and verdicts merge newest first with agent names', () => {
  const items = mergeHistory(snapshot)
  assert.equal(items.length, 5)
  assert.deepEqual(
    items.map((item) => item.at),
    [...items.map((item) => item.at)].sort((a, b) => b - a),
  )
  assert.deepEqual(agentNames(items), ['Actor unknown', 'Project manager', 'QA', 'Worker'])
})

test('only a failed check or a failed criterion counts as a failure', () => {
  const failed = mergeHistory(snapshot).filter((item) => item.failed)
  assert.deepEqual(failed.map((item) => item.label).sort(), ['Check failed', 'Criterion AC-1 failed'])
})

test('a taskless event links one unambiguous run only', () => {
  const run = mergeHistory(snapshot).find((item) => item.label === 'Run started')
  assert.equal(run.run, 'lane-a')
  const twice = { ...snapshot, lanes: [...snapshot.lanes, { ...snapshot.lanes[0], id: 'lane-b' }] }
  assert.equal(mergeHistory(twice).find((item) => item.label === 'Run started').run, undefined)
})

test('verdicts with no actor are named Actor unknown', () => {
  const item = mergeHistory(snapshot).find((entry) => entry.label === 'Criterion AC-2 passed')
  assert.equal(item.who, 'Actor unknown')
  assert.equal(item.agent, 'Actor unknown')
})

test('six five-minute intervals end at the snapshot time', () => {
  const list = buckets(mergeHistory(snapshot), at)
  assert.equal(list.length, 6)
  assert.equal(list[5].end, at)
  assert.equal(list[0].start, at - 30 * minute)
  assert.deepEqual(
    list.map((bucket) => bucket.items.length),
    [0, 0, 0, 0, 1, 3],
  )
})

test('an interval edge belongs to exactly one interval', () => {
  const edge = { ...snapshot, events: [{ ...snapshot.events[0], at: at - 5 * minute }], verdicts: [] }
  const counts = buckets(mergeHistory(edge), at).map((bucket) => bucket.items.length)
  assert.deepEqual(counts, [0, 0, 0, 0, 1, 0])
})

test('search and agent narrow the feed, and counts agree with it', () => {
  const items = mergeHistory(snapshot)
  const worker = narrow(items, { query: '', agent: 'Worker' })
  assert.equal(worker.length, 2)
  assert.equal(countByAgent(items, 'Worker'), worker.length)
  assert.equal(narrow(items, { query: 'chart', agent: '' }).length, 4)
  assert.equal(narrow(items, { query: 'nothing here', agent: '' }).length, 0)
})

test('an interval filter keeps only its records', () => {
  const items = mergeHistory(snapshot)
  const bucket = buckets(items, at)[5]
  assert.equal(items.filter((item) => inBucket(item, bucket)).length, bucket.items.length)
  assert.equal(items.filter((item) => inBucket(item)).length, items.length)
})

test('sameDay tells the snapshot day from another day', () => {
  assert.equal(sameDay(at, at - minute), true)
  assert.equal(sameDay(at, at - 3 * 24 * 60 * minute), false)
})

test('chart tone agrees with the failure rule: a stopped run is work, not failed', () => {
  const items = mergeHistory({
    ...snapshot,
    events: [...snapshot.events, { at: at - 4 * minute, role: 'main', task: null, label: 'Run stopped', state: 'Blocked' }],
  })
  const tones = items.map(tone)
  const failures = items.filter((item) => item.failed).length
  assert.equal(tones.filter((value) => value === 'Blocked').length, failures)
  assert.equal(tone(items.find((item) => item.label === 'Run stopped')), 'Running')
})
