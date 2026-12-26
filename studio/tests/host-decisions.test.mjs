import { test } from 'node:test'
import assert from 'node:assert/strict'
import { decisionCards, explainable, explanationKind, requestRaw } from '../host/decisions.ts'
import { plainExplanation, projectData, reviewTaskIds, screenItems, styleItems } from '../host/project.ts'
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
  advice: 'yes',
  adviceReason: 'The checks passed.',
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
  const secret = { ...explanation, yesEffect: 'Use api_key: abc123' }
  assert.equal(plainExplanation(secret), null)
})

const criterion = (extra = {}) => ({
  id: 'AC-01',
  text: 'Owners can pass manual evidence',
  outcome: 'review',
  reason: 'Waiting for a reviewer.',
  stale: false,
  review: true,
  manualReview: true,
  artifacts: [],
  ...extra,
})

test('a manual criterion that waits for a judgement or is stale is one screen card', () => {
  const proof = {
    task: 'task-1',
    attempt: 'a1',
    criteria: [
      criterion(),
      criterion({ id: 'AC-02', outcome: 'stale', review: true, stale: true }),
      criterion({ id: 'AC-03', outcome: 'passed', review: false }),
      criterion({ id: 'AC-04', review: true, manualReview: false }),
    ],
  }
  const cards = screenItems([{ taskId: 'task-1', proof }])
  assert.deepEqual(cards.map((c) => c.id), ['screen/task-1/AC-01', 'screen/task-1/AC-02'])
  assert.deepEqual(cards[0].screen, { criterion: 'AC-01', attempt: 'a1', picture: false })
})

test('a screen card says whether its picture exists', () => {
  const shot = { check: 'login', kind: 'screenshot', name: 'login.png', size: 10 }
  const proof = { task: 'task-1', attempt: 'a1', criteria: [criterion({ artifacts: [shot] })] }
  const [card] = screenItems([{ taskId: 'task-1', proof }])
  assert.equal(card.screen.picture, true)
})

test('a proof that cannot be read is one card and hides no other card', () => {
  const cards = screenItems([{ taskId: 'task-2', proof: null }])
  assert.deepEqual(cards.map((c) => c.id), ['screen/task-2/unread'])
  assert.deepEqual(cards[0].screen, { criterion: null, attempt: null, picture: false })
})

test('a proof that cannot be read asks for no explanation, a judged criterion does', () => {
  const [unread] = screenItems([{ taskId: 'task-2', proof: null }])
  const screen = { criterion: 'AC-01', attempt: null, picture: false }
  const judged = card('screen/task-1/AC-01', { source: 'screen', screen })
  assert.equal(explainable(unread), false)
  assert.equal(explainable(judged), true)
})

test('a style rule that waits for an answer is one card with its answers', () => {
  const [item] = styleItems([{ rule: 'no-raw-sql', title: 'No raw SQL', count: 2 }])
  assert.equal(item.id, 'style/no-raw-sql')
  assert.equal(item.reason, 'Found in 2 places.')
  assert.deepEqual(item.style, { rule: 'no-raw-sql', count: 2, answers: ['nativ', 'codebase'] })
})

test('only tasks of open milestones with a review criterion can have a screen', () => {
  const review = { criteria: { 'AC-01': { review: { by: 'owner' } } } }
  const plain = { criteria: { 'AC-01': {} } }
  const plan = tasksResponse.parse({
    ok: true,
    projectName: 'shop',
    overallStatus: null,
    activeMilestoneId: 'm2',
    milestones: [
      {
        id: 'm1',
        name: 'Done',
        status: 'completed',
        progressPercentage: 100,
        tasks: [
          { id: 'task-0', title: 'Old', status: 'completed', isAvailable: true, recommendedModel: null,
            acceptanceMap: review },
        ],
      },
      {
        id: 'm2',
        name: 'Open',
        status: 'in_progress',
        progressPercentage: 0,
        tasks: [
          { id: 'task-1', title: 'Judge', status: 'pending', isAvailable: true, recommendedModel: null,
            acceptanceMap: review },
          { id: 'task-2', title: 'Plain', status: 'pending', isAvailable: true, recommendedModel: null,
            acceptanceMap: plain },
          { id: 'task-3', title: 'No map', status: 'pending', isAvailable: true, recommendedModel: null },
        ],
      },
    ],
  })
  assert.deepEqual(reviewTaskIds(plan), ['task-1'])
})

test('a screen or style card reads its explanation under the kind Core files it under', () => {
  assert.equal(explanationKind('screen'), 'proof')
  assert.equal(explanationKind('style'), 'style')
  const requests = [
    card('screen/task-1/AC-01', { source: 'screen' }),
    card('style/no-raw-sql', { source: 'style' }),
  ]
  const reads = new Map([['screen/task-1/AC-01', none]])
  const [screen, style] = decisionCards(requests, reads, new Map())
  assert.equal(screen.explanationState, 'none')
  assert.equal(screen.approvable, false)
  assert.equal(style.explanationState, 'none')
  assert.equal(style.approvable, false)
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
