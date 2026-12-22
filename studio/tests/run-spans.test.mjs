import { test } from 'node:test'
import assert from 'node:assert/strict'
import { runSpan, axisTicks } from '../src/live/agents/runSpans.ts'

const minute = 60000
const at = 100 * minute

test('a run inside the window maps to its reported times', () => {
  const span = runSpan(at - 6 * minute, at - 2 * minute, at, 10)
  assert.deepEqual(span, { left: 40, width: 40 })
})

test('the same run changes scale with the window', () => {
  const span = runSpan(at - 6 * minute, at - 3 * minute, at, 30)
  assert.equal(span.left, 80)
  assert.ok(Math.abs(span.width - 10) < 1e-9)
})

test('a run that began before the window is clipped at the left edge', () => {
  assert.deepEqual(runSpan(at - 40 * minute, at - 5 * minute, at, 10), { left: 0, width: 50 })
})

test('a run that ended before the window is left out', () => {
  assert.equal(runSpan(at - 40 * minute, at - 12 * minute, at, 10), null)
})

test('a stale lane stops at its last report, not at now', () => {
  const span = runSpan(at - 9 * minute, at - 8 * minute, at, 10)
  assert.ok(span.left + span.width < 25)
})

test('a report after the snapshot is clipped to the snapshot', () => {
  assert.deepEqual(runSpan(at - 5 * minute, at + 3 * minute, at, 10), { left: 50, width: 50 })
})

test('clock skew: a start after the snapshot is left out', () => {
  assert.equal(runSpan(at + minute, at + 2 * minute, at, 10), null)
})

test('clock skew: a last report before the start shows the start as a point', () => {
  assert.deepEqual(runSpan(at - 5 * minute, at - 8 * minute, at, 10), { left: 50, width: 0 })
})

test('ticks end at the snapshot', () => {
  assert.deepEqual(axisTicks(at, 10), [at - 10 * minute, at - 5 * minute, at])
  assert.equal(axisTicks(at, 30).length, 4)
  assert.equal(axisTicks(at, 15).at(-1), at)
})
