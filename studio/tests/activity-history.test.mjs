import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mergeHistory, sameDay } from '../src/live/activity/history.ts'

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

test('events and verdicts merge newest first', () => {
  const items = mergeHistory(snapshot)
  assert.equal(items.length, 5)
  assert.deepEqual(
    items.map((item) => item.at),
    [...items.map((item) => item.at)].sort((a, b) => b - a),
  )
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

test('sameDay tells the snapshot day from another day', () => {
  assert.equal(sameDay(at, at - minute), true)
  assert.equal(sameDay(at, at - 3 * 24 * 60 * minute), false)
})
