import { test } from 'node:test'
import assert from 'node:assert/strict'
import { checkExplanation } from '../../src/core/explain/format.ts'
import {
  adviceText,
  advisedChoice,
  answerNames,
  NO_ADVICE,
  reversibleText,
  riskColor,
  riskDetail,
  riskWord,
  SCREEN_RESULT,
  STYLE_FOLLOW,
} from '../src/live/decisions/advice.ts'
import { fixtureExplanations, shopExplanation } from './fixture.ts'

test('every explanation in the fixture passes the checks nativ applies before it is saved', () => {
  for (const explanation of fixtureExplanations) {
    assert.deepEqual(checkExplanation(explanation), [])
  }
})

test('example data nativ would refuse fails the same checks', () => {
  const withId = { ...shopExplanation, question: 'Should esc-1 continue?' }
  assert.notDeepEqual(checkExplanation(withId), [])
  const genericAdvice = { ...shopExplanation, advice: 'Continue' }
  assert.notDeepEqual(checkExplanation(genericAdvice), [])
})

test('the advised button is the one the advice names, and none names no button', () => {
  assert.equal(advisedChoice('yes'), 'yes')
  assert.equal(advisedChoice('no'), 'no')
  assert.equal(advisedChoice('none'), undefined)
})

test('advice reads as the adviser reason, or says no recommendation was supplied', () => {
  assert.equal(adviceText({ advice: 'yes', adviceReason: 'The last price checks passed.' }), 'The last price checks passed.')
  assert.equal(adviceText({ advice: 'none', adviceReason: '' }), NO_ADVICE)
  assert.equal(NO_ADVICE, 'No recommendation supplied')
})

test('each risk level has its word and a status colour', () => {
  assert.equal(riskWord('low'), 'Low risk')
  assert.equal(riskWord('medium'), 'Medium risk')
  assert.equal(riskWord('high'), 'High risk')
  assert.equal(riskWord('unknown'), 'Risk not stated')
  assert.equal(riskColor('low'), 'var(--teal)')
  assert.equal(riskColor('medium'), 'var(--gold)')
  assert.equal(riskColor('high'), 'var(--coral)')
  assert.equal(riskColor('unknown'), 'var(--gold)')
})

test('an unknown undo answer says the request does not state it', () => {
  const text = reversibleText({ reversible: 'unknown', reversibleNote: '' })
  assert.equal(text, 'The request does not state whether this can be undone.')
  assert.equal(reversibleText({ reversible: 'no', reversibleNote: 'It is final.' }), 'It is final.')
})

test('risk detail joins the reason and the undo sentence without empty gaps', () => {
  const detail = riskDetail({ ...shopExplanation, riskReason: '', reversible: 'unknown', reversibleNote: '' })
  assert.equal(detail, 'The request does not state whether this can be undone.')
})

test('a code style yes always follows nativ and a no always keeps the codebase', () => {
  assert.deepEqual(STYLE_FOLLOW, { yes: 'nativ', no: 'codebase' })
})

test('a screen yes passes its criterion and a no fails it', () => {
  assert.deepEqual(SCREEN_RESULT, { yes: 'pass', no: 'fail' })
})

test('the answers named without an explanation depend on the kind of request', () => {
  assert.deepEqual(answerNames({ source: 'style' }), {
    yes: "Follow nativ's rule",
    no: 'Allow matching the existing code',
  })
  assert.deepEqual(answerNames({ source: 'screen' }), { yes: 'Pass', no: 'Fail' })
  assert.deepEqual(answerNames({ source: 'escalation' }), { yes: 'Approve', no: 'Reject' })
})
