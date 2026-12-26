import { test } from 'node:test'
import assert from 'node:assert/strict'
import { unconfirmedOf, unconfirmedWords } from '../src/live/technical/job-texts.ts'

test('a lost reply says to check the latest state, in the attention color', () => {
  assert.deepEqual(unconfirmedOf('lost'), {
    text: 'Reply lost. Check the latest state before trying again.',
    tone: 'wait',
  })
})

test('an unknown result says Studio could not confirm it, in the attention color', () => {
  assert.deepEqual(unconfirmedOf('unknown'), {
    text: 'Studio could not confirm the result. Check the latest state before trying again.',
    tone: 'wait',
  })
  assert.equal(unconfirmedWords.unknown.tone, 'wait')
})

test('a running, done, failed or idle job has no unconfirmed words', () => {
  for (const state of ['idle', 'starting', 'running', 'done', 'failed']) {
    assert.equal(unconfirmedOf(state), undefined, state)
  }
})
