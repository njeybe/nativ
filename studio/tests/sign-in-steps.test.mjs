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
import { canStart, signInCommand, signInReplySchema } from '../src/live/technical/sign-in-steps.ts'

const running = { state: 'running' }
const done = { state: 'done', connected: true }
const failed = { state: 'failed', message: 'The sign-in did not finish. Check the terminal.' }
const unknown = { state: 'unknown' }

test('a provider with no entry, or another provider, shows idle', () => {
  assert.deepEqual(statusFor(undefined, 'claude-cli'), { state: 'idle' })
  assert.deepEqual(statusFor({ subject: 'codex-cli', status: running }, 'claude-cli'), { state: 'idle' })
})

test('the provider in view shows the status its entry holds', () => {
  assert.deepEqual(statusFor({ subject: 'claude-cli', status: running }, 'claude-cli'), running)
})

test('starting is not polled and cannot be started again', () => {
  const starting = { state: 'starting' }
  assert.equal(needsPoll(starting), false)
  assert.equal(canStart(starting), false)
})

test('a running sign-in is polled after one interval and cannot be started again', () => {
  assert.equal(needsPoll(running), true)
  assert.equal(firstPollMs(running), pollMs)
  assert.equal(canStart(running), false)
})

test('a lost start is polled at once and is not repeated until the host answers', () => {
  const lost = { state: 'lost' }
  assert.equal(needsPoll(lost), true)
  assert.equal(firstPollMs(lost), 0)
  assert.equal(canStart(lost), false)
})

test('done, failed and unknown stop the polling and allow a new start', () => {
  for (const view of [done, failed, unknown]) {
    assert.equal(needsPoll(view), false, view.state)
    assert.equal(canStart(view), true, view.state)
  }
  assert.equal(canStart({ state: 'idle' }), true)
})

test('a 4xx start is failed, with the text Studio shows', () => {
  const status = startFailure(new ApiError(422, 'No code is open for this change.'))
  assert.deepEqual(status, { state: 'failed', message: 'No code is open for this change.' })
})

test('a 5xx start or a start whose reply never came is lost', () => {
  assert.deepEqual(startFailure(new ApiError(503, 'Core is unavailable.')), { state: 'lost' })
  assert.deepEqual(startFailure(new TypeError('fetch failed')), { state: 'lost' })
})

test('each read of a sign-in leaves that state for its provider', () => {
  assert.deepEqual(nextEntry('claude-cli', running), { subject: 'claude-cli', status: running })
  assert.deepEqual(nextEntry('claude-cli', done), { subject: 'claude-cli', status: done })
  assert.deepEqual(nextEntry('claude-cli', failed), { subject: 'claude-cli', status: failed })
  assert.deepEqual(nextEntry('claude-cli', unknown), { subject: 'claude-cli', status: unknown })
})

test('the host reply keeps done with its connected flag and rejects an unknown state', () => {
  const reply = signInReplySchema.parse({ ok: true, job: done })
  assert.deepEqual(reply.job, done)
  assert.equal(signInReplySchema.safeParse({ ok: true, job: { state: 'idle' } }).success, false)
})

test('a running sign-in shows the command to copy for a CLI provider only', () => {
  assert.equal(signInCommand('claude-cli'), 'claude auth login')
  assert.equal(signInCommand('codex-cli'), 'codex login')
  assert.equal(signInCommand('gemini-api'), undefined)
  assert.equal(signInCommand('constructor'), undefined)
})
