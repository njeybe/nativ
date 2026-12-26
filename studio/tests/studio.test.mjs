import { test } from 'node:test'
import assert from 'node:assert/strict'
import { inheritedRoles } from '../src/live/summary.ts'
import { createElement } from 'react'

test('Roles without their own setting inherit Worker and are listed once', () => {
  const data = {
    roles: [{ role: 'worker' }, { role: 'architect' }],
    tasks: [{ role: 'backend' }, { role: 'backend' }],
    lanes: [{ role: 'frontend' }, { role: 'architect' }],
  }
  assert.deepEqual(inheritedRoles(data), ['backend', 'frontend'])
})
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
