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

import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { createServer } from 'vite'
import { fileURLToPath } from 'node:url'

test('Task evidence review', async (t) => {
  const vite = await createServer({
    root: fileURLToPath(new URL('..', import.meta.url)),
    configFile: false,
    server: { middlewareMode: true, hmr: false, watch: null },
    optimizeDeps: { noDiscovery: true },
  })
  t.after(() => vite.close())
  const { ReviewPanel, submitDecision } = await vite.ssrLoadModule('/src/live/Proofs.tsx')
  const render = (props) => renderToStaticMarkup(createElement(ReviewPanel, props))
  const proof = { task: 'task-1', attempt: null, criteria: [] }
  assert.match(render({}), /Loading evidence/)
  assert.match(render({ proof }), /Nothing to review/)
  assert.match(render({ error: 'Could not load evidence.' }), /Could not load evidence.*Retry/)
  const item = {
    id: 'c1',
    text: 'Check the layout',
    outcome: 'pass',
    reason: 'Previous result',
    stale: true,
    review: true,
    artifacts: [],
  }
  proof.criteria.push(item)
  const pending = render({ proof, busy: true })
  assert.match(pending, /Stale.*Previous result.*Decide again/)
  assert.match(pending, /disabled[^>]*>Pass.*disabled[^>]*>Fail/)
  assert.doesNotMatch(render({ proof: { ...proof, criteria: [{ ...item, review: false }] } }), /<button/)

  const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json({ ok: true }))
  await submitDecision(proof.task, item.id, 'pass', '  Looks good  ')
  const [path, request] = fetch.mock.calls[0].arguments
  assert.equal(path, '/api/proofs/decide')
  assert.equal(request.method, 'POST')
  assert.equal(request.headers['X-Studio'], '1')
  assert.deepEqual(JSON.parse(request.body), {
    task: proof.task,
    criterion: item.id,
    result: 'pass',
    note: 'Looks good',
  })
  fetch.mock.mockImplementation(() => Response.json({ error: 'Save declined' }, { status: 409 }))
  await assert.rejects(submitDecision(proof.task, item.id, 'fail', '  '), /Save declined/)
  assert.deepEqual(JSON.parse(fetch.mock.calls[1].arguments[1].body), {
    task: proof.task,
    criterion: item.id,
    result: 'fail',
  })
  assert.match(render({ proof }), /pass.*Previous result/)
})
