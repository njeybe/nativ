import { test } from 'node:test'
import assert from 'node:assert/strict'
import { initial, assignment, parseChoices } from '../src/data/models.ts'
import { finish, search, sampleTasks, effectiveModel } from '../src/data/tasks.ts'
const custom = { ...initial, Worker: { model: 'Gemini Pro', effort: 'Medium' } }
test('Subagents inherit Worker until explicitly assigned', () => {
  assert.deepEqual(assignment('Backend', custom), custom.Worker)
  assert.deepEqual(assignment('Frontend', custom), initial.Frontend)
  assert.deepEqual(assignment('Backend', { ...custom, Backend: initial.Architect }), initial.Architect)
})
test('Only future work changes models', () => {
  for (const task of sampleTasks.filter((t) => t.status !== 'Queued'))
    assert.equal(effectiveModel(task, custom), task.model)
  const next = sampleTasks.find((t) => t.id === 90)
  assert.equal(effectiveModel(next, custom), 'Gemini Pro')
  const done = finish(sampleTasks, custom)
  assert.equal(
    effectiveModel(
      done.find((t) => t.id === 90),
      initial,
    ),
    'Gemini Pro',
  )
  assert.ok(done.every((t) => t.status === 'Done'))
})
test('Filter and search by status, task number and model', () => {
  assert.equal(search(sampleTasks, initial, 'Running', '').length, 2)
  assert.equal(search(sampleTasks, initial, 'All', '#89')[0].role, 'QA')
  assert.equal(search(sampleTasks, initial, 'Queued', 'gpt-5.2').length, 2)
  assert.equal(search(sampleTasks, initial, 'Done', 'unknowntask').length, 0)
})
test('Guard against invalid assignments in local storage', () => {
  assert.deepEqual(parseChoices(JSON.stringify(initial)), initial)
  assert.throws(() => parseChoices(JSON.stringify({ ...initial, Worker: null })))
  assert.throws(() => parseChoices('invalid'))
})
