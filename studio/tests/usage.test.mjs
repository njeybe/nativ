import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  moneyText,
  roleName,
  tokenText,
  tokensOf,
  usageQuery,
  usageRows,
} from '../src/live/technical/usage-rows.ts'

const counts = (inputTokens, outputTokens, estimateUsd) => ({
  inputTokens,
  outputTokens,
  estimateUsd,
  unpricedRecords: estimateUsd === null ? 1 : 0,
  records: 1,
})

const breakdown = {
  period: 'this-week',
  from: '2026-12-21',
  to: '2026-12-26',
  total: {
    inputTokens: 90000,
    outputTokens: 26680,
    estimateUsd: 1.35,
    unpricedRecords: 1,
    records: 4,
  },
  days: [
    { day: '2026-12-22', ...counts(12000, 2280, 0.12) },
    { day: '2026-12-23', ...counts(28000, 4900, 0.37) },
    { day: '2026-12-24', ...counts(20000, 500, null) },
    { day: '2026-12-26', ...counts(30000, 19000, 0.86) },
  ],
  models: [
    { model: 'claude-haiku-5-5', ...counts(50000, 10000, 0.5) },
    { model: null, ...counts(40000, 16680, 0.85) },
  ],
  roles: [
    { role: 'nativ:worker', ...counts(60000, 20000, 0.9) },
    { role: 'main', ...counts(30000, 6680, 0.45) },
  ],
}

test('roles show plain job words and keep unknown roles as recorded', () => {
  assert.equal(roleName('nativ:worker'), 'Builder')
  assert.equal(roleName('verifier'), 'Checker')
  assert.equal(roleName('main'), 'Project manager')
  assert.equal(roleName('explorer'), 'explorer')
  assert.equal(roleName(null), 'Not recorded')
})

test('a missing price is a dash and a number is in dollars', () => {
  assert.equal(moneyText(null), '—')
  assert.equal(moneyText(0.12), '$0.12')
})

test('tokens are input and output together, shown with separators', () => {
  assert.equal(tokensOf(breakdown.total), 116680)
  assert.equal(tokenText(116680), '116,680')
})

test('each view adds up to the same project total', () => {
  for (const view of ['Day', 'Model', 'Role']) {
    const rows = usageRows(breakdown, view)
    const sum = rows.reduce((all, row) => all + row.tokens, 0)
    assert.equal(sum, tokensOf(breakdown.total), view)
  }
})

test('day rows keep the missing price as null and scale bars to the largest row', () => {
  const rows = usageRows(breakdown, 'Day')
  assert.equal(rows[2].estimateUsd, null)
  assert.equal(rows[3].share, 1)
  assert.equal(rows[0].label, 'Dec 22')
  assert.equal(rows[0].inputTokens, 12000)
  assert.equal(rows[0].outputTokens, 2280)
})

test('model and role rows use their names, not ids', () => {
  assert.equal(usageRows(breakdown, 'Model')[1].label, 'Not recorded')
  assert.deepEqual(
    usageRows(breakdown, 'Role').map((row) => row.label),
    ['Builder', 'Project manager'],
  )
})

test('the query asks for this week in the given time zone', () => {
  assert.equal(usageQuery('Europe/Paris'), 'period=this-week&timeZone=Europe%2FParis')
})
