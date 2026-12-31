import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { neverReached } from '../host/jobs.ts'
import { slowRequest } from '../host/slow-request.ts'

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

// A local server stands in for Core; it is closed with the test, even with a reply still held open.
async function serve(t, handler) {
  const server = createServer(handler)
  t.after(() => {
    server.closeAllConnections()
    server.close()
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  return 'http://127.0.0.1:' + server.address().port + '/api/pipeline/'
}

// A port that was open a moment ago and that nothing listens on now.
async function closedOrigin() {
  const server = createServer()
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address()
  await new Promise((resolve) => server.close(resolve))
  return 'http://127.0.0.1:' + port + '/api/pipeline/'
}

// The input send gives a write; the signal is the only thing that can end the wait.
function write(origin, signal = AbortSignal.timeout(5000)) {
  return slowRequest({
    url: origin + 'worktrees/action',
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: 'session=abc' },
    body: JSON.stringify({ action: 'merge', taskId: 'task-86' }),
    signal,
  })
}

test('an answer that comes after a delay is returned whole, and the request arrives as sent', async (t) => {
  const seen = []
  const origin = await serve(t, async (req, res) => {
    let body = ''
    for await (const chunk of req) body += chunk
    seen.push({ method: req.method, cookie: req.headers.cookie, type: req.headers['content-type'], body })
    await sleep(400)
    res.setHeader('Content-Type', 'application/json')
    res.end(JSON.stringify({ ok: true, message: 'merge task-86 done.' }))
  })
  const reply = await write(origin)
  assert.deepEqual(reply, { ok: true, status: 200, raw: { ok: true, message: 'merge task-86 done.' } })
  assert.deepEqual(seen, [{
    method: 'POST',
    cookie: 'session=abc',
    type: 'application/json',
    body: '{"action":"merge","taskId":"task-86"}',
  }])
})

test('an error status keeps its status and its JSON body', async (t) => {
  const origin = await serve(t, (req, res) => {
    res.writeHead(400, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify({ ok: false, code: 'MERGE_REJECTED', error: 'Task is not completed.' }))
  })
  const reply = await write(origin)
  assert.deepEqual(reply, {
    ok: false,
    status: 400,
    raw: { ok: false, code: 'MERGE_REJECTED', error: 'Task is not completed.' },
  })
})

test('a body that is not JSON reads as null, with its status', async (t) => {
  const origin = await serve(t, (req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/plain' })
    res.end('Done, maybe.')
  })
  assert.deepEqual(await write(origin), { ok: true, status: 200, raw: null })
})

test('a redirect is never followed and fails the way fetch with redirect error does', async (t) => {
  let followed = 0
  const origin = await serve(t, (req, res) => {
    if (req.url.endsWith('/elsewhere')) {
      followed += 1
      res.end('{}')
      return
    }
    res.writeHead(302, { Location: '/api/pipeline/elsewhere' }).end()
  })
  await assert.rejects(write(origin), (err) => err instanceof TypeError && err.message === 'fetch failed')
  assert.equal(followed, 0)
})

test('only the signal ends a wait, and then the wait rejects with TimeoutError', async (t) => {
  const origin = await serve(t, () => {})
  await assert.rejects(write(origin, AbortSignal.timeout(150)), (err) => err.name === 'TimeoutError')
})

test('a signal that is already aborted rejects at once, before any connection', async () => {
  await assert.rejects(write('http://127.0.0.1:9/api/pipeline/', AbortSignal.abort()), (err) => {
    return err.name === 'AbortError'
  })
})

test('a refused connection rejects with an error that neverReached understands', async () => {
  const origin = await closedOrigin()
  await assert.rejects(write(origin), (err) => {
    assert.equal(err.cause.code, 'ECONNREFUSED')
    assert.equal(neverReached(err), true)
    return true
  })
})

test('a connection that breaks during the answer rejects instead of waiting', { timeout: 10000 }, async (t) => {
  const origin = await serve(t, (req, res) => {
    res.writeHead(200, { 'Content-Type': 'application/json' })
    res.write('{"ok"')
    setTimeout(() => res.destroy(), 50)
  })
  await assert.rejects(write(origin))
})
