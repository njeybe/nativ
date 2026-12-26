import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ApiError } from '../src/live/client.ts'
import {
  firstPollMs,
  needsPoll,
  nextEntry,
  pollMs,
  startFailure,
  statusFor,
} from '../src/live/job-status.ts'

const done = { state: 'done', result: { measures: [] } }
const failed = { state: 'failed', message: 'The benchmark run failed. Check the terminal.' }
const unknown = { state: 'unknown' }

test('a subject with no entry, or another subject, shows idle', () => {
  assert.deepEqual(statusFor(undefined, 'project'), { state: 'idle' })
  assert.deepEqual(statusFor({ subject: 'task-86', status: { state: 'running' } }, 'project'), { state: 'idle' })
})

test('the subject in view shows the status its entry holds', () => {
  assert.deepEqual(statusFor({ subject: 'project', status: { state: 'running' } }, 'project'), { state: 'running' })
})

test('a 4xx start is failed, with the text Studio shows', () => {
  const status = startFailure(new ApiError(409, 'This agent is no longer running. Reopen Agents.'))
  assert.deepEqual(status, { state: 'failed', message: 'This agent is no longer running. Reopen Agents.' })
})

test('a 5xx start is lost, and so is a start whose reply never came', () => {
  assert.deepEqual(startFailure(new ApiError(503, 'Core is unavailable.')), { state: 'lost' })
  assert.deepEqual(startFailure(new TypeError('fetch failed')), { state: 'lost' })
})

test('a running or lost job is polled; idle, starting, done, failed and unknown are not', () => {
  assert.equal(needsPoll({ state: 'running' }), true)
  assert.equal(needsPoll({ state: 'lost' }), true)
  for (const status of [{ state: 'idle' }, { state: 'starting' }, done, failed, unknown]) {
    assert.equal(needsPoll(status), false, status.state)
  }
})

test('a lost start is read at once, and a running job waits one poll', () => {
  assert.equal(firstPollMs({ state: 'lost' }), 0)
  assert.equal(firstPollMs({ state: 'running' }), pollMs)
})

test('each read of a job leaves that state for its subject', () => {
  assert.deepEqual(nextEntry('project', { state: 'running' }), { subject: 'project', status: { state: 'running' } })
  assert.deepEqual(nextEntry('project', done), { subject: 'project', status: done })
  assert.deepEqual(nextEntry('project', failed), { subject: 'project', status: failed })
  assert.deepEqual(nextEntry('project', unknown), { subject: 'project', status: unknown })
})

test('a done, failed or unknown read stops the polling', () => {
  for (const view of [done, failed, unknown]) {
    assert.equal(needsPoll(nextEntry('project', view).status), false, view.state)
  }
})
