import { test } from 'node:test'
import assert from 'node:assert/strict'
import { decisionCards, explanationKind, requestRaw } from '../host/decisions.ts'
import { plainExplanation, projectData } from '../host/project.ts'
import { tasksResponse } from '../../src/modules/studio-api/index.ts'

const explanation = {
  question: 'Should the team continue?',
  yesEffect: 'The team continues.',
  noEffect: 'The work waits.',
  yesLabel: 'Continue',
  noLabel: 'Wait',
  riskLevel: 'low',
  riskReason: 'Undo removes the change.',
  reversible: 'yes',
  reversibleNote: 'Undo is available.',
  advice: 'Continue',
  adviceReason: 'Checks passed.',
}

function card(id, extra = {}) {
  return {
    id,
    source: 'escalation',
    title: 'Your decision is required',
    reason: 'Decide.',
    tasks: ['task-1'],
    raised: 1,
    sensitive: false,
    bulk: false,
    matched: true,
    change: 'Change.',
    impact: 'Impact.',
    recommendation: null,
    alternatives: [],
    version: 'v1',
    ...extra,
  }
}

const current = { state: 'current', explanation }
const none = { state: 'none', explanation: null }

test('a release that waits on an escalation for the same task is one card', () => {
  const requests = [
    card('review/esc-1'),
    card('plan/chg-1', { source: 'plan-change', releasesTask: true }),
  ]
  const cards = decisionCards(requests, new Map([['review/esc-1', current]]), new Map())
  assert.deepEqual(cards.map((c) => c.id), ['review/esc-1'])
})

test('a release with no escalation on its task stays a card of its own', () => {
  const requests = [card('plan/chg-1', { source: 'plan-change', releasesTask: true, tasks: ['task-2'] })]
  const cards = decisionCards(requests, new Map(), new Map())
  assert.deepEqual(cards.map((c) => c.id), ['plan/chg-1'])
})

test('a current explanation makes the card approvable and names the affected work', () => {
  const names = new Map([['task-1', 'Receipts show the tax']])
  const [item] = decisionCards([card('review/esc-1')], new Map([['review/esc-1', current]]), names)
  assert.equal(item.approvable, true)
  assert.equal(item.explanationState, 'current')
  assert.equal(item.explanation.yesLabel, 'Continue')
  assert.equal(item.affected, 'Receipts show the tax')
})

test('a missing or stale explanation leaves the card unapprovable', () => {
  const requests = [card('review/esc-1'), card('lesson/l-1', { source: 'lesson', tasks: [] })]
  const reads = new Map([
    ['review/esc-1', { state: 'stale', explanation: null }],
    ['lesson/l-1', none],
  ])
  const [first, second] = decisionCards(requests, reads, new Map())
  assert.equal(first.approvable, false)
  assert.equal(first.explanationState, 'stale')
  assert.equal(first.explanation, null)
  assert.equal(second.approvable, false)
  assert.equal(second.explanationState, 'none')
})

test('a card with no task name has a null affected name, never a technical id', () => {
  const [item] = decisionCards([card('lesson/l-1', { source: 'lesson', tasks: [] })], new Map(), new Map())
  assert.equal(item.affected, null)
})

test('sensitive requests are decided on this computer only', () => {
  const [item] = decisionCards([card('review/esc-1', { sensitive: true })], new Map(), new Map())
  assert.equal(item.allowed, 'computer')
  const [plain] = decisionCards([card('lesson/l-1', { source: 'lesson' })], new Map(), new Map())
  assert.equal(plain.allowed, 'decide')
})

test('a request id maps to its explanation kind and record id', () => {
  assert.equal(requestRaw('review/esc-1'), 'esc-1')
  assert.equal(requestRaw('access/card/7'), 'card/7')
  assert.equal(explanationKind('plan-change'), 'plan-change')
  assert.equal(explanationKind('access'), 'access')
})

test('an explanation with a field the display rules refuse is not usable', () => {
  assert.deepEqual(plainExplanation(explanation), explanation)
  const secret = { ...explanation, advice: 'Use api_key: abc123' }
  assert.equal(plainExplanation(secret), null)
})

test('task and milestone outcomes stay null when none was written', () => {
  const plan = tasksResponse.parse({
    ok: true,
    projectName: 'shop',
    overallStatus: null,
    activeMilestoneId: 'm1',
    milestones: [
      {
        id: 'm1',
        name: 'Checkout',
        status: 'in_progress',
        progressPercentage: 0,
        outcomeName: 'A smoother checkout',
        tasks: [
          {
            id: 'task-1',
            title: 'Add rule',
            status: 'pending',
            isAvailable: true,
            recommendedModel: null,
            outcome: { title: 'Receipts show the tax', result: 'Shown on every receipt' },
          },
          { id: 'task-2', title: 'Refactor', status: 'pending', isAvailable: true, recommendedModel: null },
        ],
      },
    ],
  })
  const { milestones, tasks } = projectData(plan)
  assert.equal(milestones[0].outcomeName, 'A smoother checkout')
  assert.equal(tasks[0].outcomeTitle, 'Receipts show the tax')
  assert.equal(tasks[0].outcomeResult, 'Shown on every receipt')
  assert.equal(tasks[1].outcomeTitle, null)
  assert.equal(tasks[1].outcomeResult, null)
})
