import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { fixture, liveAgent } from './fixture.ts'
import { agentRef } from '../host/actions.ts'
import { JOB_LIMITS } from '../host/jobs.ts'
import { STUDIO_CLIENT } from '../src/live/contract.ts'

const client = String(STUDIO_CLIENT)
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const liveRef = agentRef(liveAgent)

async function signedHost(t, { owner = true, options } = {}) {
  const f = await fixture(options)
  t.after(f.close)
  const grant = await fetch(f.issueLink(owner), { redirect: 'manual' })
  assert.equal(grant.status, 303)
  const cookie = grant.headers.get('set-cookie').split(';')[0]
  const request = async (method, path, payload) => {
    const response = await fetch(f.address + '/api/' + path, {
      method,
      headers: {
        origin: f.address,
        'Content-Type': 'application/json',
        'X-Studio': '1',
        'X-Studio-Client': client,
        cookie,
      },
      body: payload === undefined ? undefined : JSON.stringify(payload),
    })
    return { status: response.status, body: await response.json() }
  }
  return { f, request }
}

// Polls a job until it leaves running, or returns the last state after the wait.
async function settle(request, kind, subject) {
  for (let i = 0; i < 80; i++) {
    const { body } = await request('GET', `jobs?kind=${kind}&subject=${subject}`)
    if (body.job.state !== 'running') return body.job
    await sleep(25)
  }
  return { state: 'still-running' }
}

const writes = [
  { path: 'worktrees/action', body: { action: 'remove', taskId: 'task-86' }, reply: 'remove task-86 done.' },
  { path: 'inbox', body: { agent: liveRef, text: 'Check the ids.' } },
  { path: 'tasks/release', body: { taskId: 'task-89' }, reply: 'task-89 released.' },
  { path: 'triage/config', body: { autoTriageEnabled: true, riskThreshold: 'all_non_destructive' } },
  { path: 'style/decide', body: { rule: 'no-raw-sql', follow: 'yes' }, reply: 'no-raw-sql: follow yes.' },
  { path: 'digest/undo', body: { id: 'dig-1' }, reply: 'Undid dig-1.' },
  { path: 'digest/seen', body: { ids: 'all' } },
]

for (const write of writes) {
  test(`owner ${write.path} reaches Core and replies with named fields only`, async (t) => {
    const { f, request } = await signedHost(t)
    const reply = await request('POST', write.path, write.body)
    assert.equal(reply.status, 200)
    assert.equal(reply.body.ok, true)
    assert.equal(f.state.moved.filter((entry) => entry.startsWith(write.path + ' ')).length, 1)
    if (write.reply) assert.equal(reply.body.message, write.reply)
    assert.doesNotMatch(JSON.stringify(reply.body), /internal|contract text|secret|humanCard/)
  })

  test(`a Core refusal for ${write.path} gives a fixed text, not Core's words or unavailable`, async (t) => {
    const { f, request } = await signedHost(t)
    f.state.movedRefuse[write.path] = { status: 400, code: 'VALIDATION_ERROR', message: 'Core says no.' }
    const reply = await request('POST', write.path, write.body)
    assert.equal(reply.status, 422)
    assert.doesNotMatch(reply.body.error, /unavailable|Core says no/)
  })

  test(`${write.path} with Core down answers core-unavailable`, async (t) => {
    const { f, request } = await signedHost(t)
    f.state.offline = true
    const reply = await request('POST', write.path, write.body)
    assert.equal(reply.status, 503)
    assert.equal(reply.body.code, 'core-unavailable')
    assert.equal(reply.body.error, 'Core is unavailable.')
    assert.equal(f.state.moved.length, 0)
  })

  test(`${write.path} refuses bad input and extra fields before Core is called`, async (t) => {
    const { f, request } = await signedHost(t)
    const extra = await request('POST', write.path, { ...write.body, extra: true })
    assert.equal(extra.status, 400)
    const empty = await request('POST', write.path, {})
    assert.equal(empty.status, 400)
    assert.equal(f.state.moved.length, 0)
  })

  test(`${write.path} sends nothing for a viewer or after the session is lost`, async (t) => {
    const viewer = await signedHost(t, { owner: false })
    const refused = await viewer.request('POST', write.path, write.body)
    assert.equal(refused.status, 403)
    const { f, request } = await signedHost(t)
    await f.restartHost()
    const lost = await request('POST', write.path, write.body)
    assert.equal(lost.status, 401)
    assert.equal(f.state.moved.length, 0)
  })
}

test('an owner read of agents shows hashed keys and nothing else from Core', async (t) => {
  const { request } = await signedHost(t)
  const { status, body } = await request('GET', 'agents')
  assert.equal(status, 200)
  assert.equal(body.agents[0].key, liveRef)
  assert.doesNotMatch(JSON.stringify(body), /sensitive-session|internal-only/)
})

test('inbox reads take a hashed agent id, and an id that is not live is refused', async (t) => {
  const { f, request } = await signedHost(t)
  const read = await request('GET', 'inbox?agent=' + liveRef)
  assert.equal(read.status, 200)
  assert.deepEqual(read.body.messages, [])
  assert.equal((await request('GET', 'inbox?agent=0123456789abcdef0123')).status, 409)
  assert.equal((await request('GET', 'inbox?agent=' + liveAgent)).status, 400)
  assert.equal((await request('GET', 'inbox')).status, 400)
  assert.equal(f.state.moved.length, 0)
})

test('an inbox send reaches Core with the agent key and refuses an id that is not live', async (t) => {
  const { f, request } = await signedHost(t)
  const sent = await request('POST', 'inbox', { agent: liveRef, text: ' Pause and check. ' })
  assert.equal(sent.status, 200)
  assert.equal(f.state.moved.length, 1)
  assert.equal(f.state.moved[0], `inbox {"agent":"${liveAgent}","text":"Pause and check."}`)
  const unknown = await request('POST', 'inbox', { agent: '0123456789abcdef0123', text: 'hi' })
  assert.equal(unknown.status, 409)
  assert.equal(f.state.moved.length, 1)
})

test('the digest reply drops undo.before, which can hold contract text', async (t) => {
  const { request } = await signedHost(t)
  const { status, body } = await request('GET', 'digest')
  assert.equal(status, 200)
  assert.deepEqual(body.entries[0].undo, { status: 'available', restores: 'The approval of lesson-1' })
  assert.doesNotMatch(JSON.stringify(body), /contract text|internal-person/)
})

test('the read routes answer named fields and drop Core extras', async (t) => {
  const { request } = await signedHost(t)
  const paths = [
    'risk', 'status', 'triage/status', 'usage', 'studio/home/stats', 'telemetry/detailed',
    'benchmarks', 'benchmarks/summary',
  ]
  for (const path of paths) {
    const { status, body } = await request('GET', path)
    assert.equal(status, 200, path)
    assert.doesNotMatch(JSON.stringify(body), /internal|secret|private prompt|contract text/, path)
  }
  const risk = await request('GET', 'risk')
  assert.equal(risk.body.files[0].reasons, undefined)
})

test('a read with Core down answers core-unavailable', async (t) => {
  const { f, request } = await signedHost(t)
  f.state.offline = true
  const { status, body } = await request('GET', 'agents')
  assert.equal(status, 503)
  assert.equal(body.code, 'core-unavailable')
})

test('a second benchmark start joins the running job, and the poll ends with its result', async (t) => {
  const { f, request } = await signedHost(t)
  f.state.slow['benchmarks/run'] = 150
  const first = await request('POST', 'benchmarks/run', {})
  assert.equal(first.body.job.state, 'running')
  const second = await request('POST', 'benchmarks/run', {})
  assert.equal(second.body.job.state, 'running')
  const job = await settle(request, 'benchmarks', 'project')
  assert.equal(job.state, 'done')
  assert.equal(job.result.rows[0].label, 'Speed')
  assert.equal(f.state.moved.filter((entry) => entry.startsWith('benchmarks/run ')).length, 1)
})

test('a job past its limit is unknown, and a late Core reply never makes it failed', async (t) => {
  const saved = JOB_LIMITS.triage
  JOB_LIMITS.triage = 100
  t.after(() => {
    JOB_LIMITS.triage = saved
  })
  const { f, request } = await signedHost(t)
  f.state.hang.push('triage/evaluate')
  const started = await request('POST', 'triage/evaluate', { escalationId: 'esc-1' })
  assert.equal(started.body.job.state, 'running')
  const job = await settle(request, 'triage', 'esc-1')
  assert.equal(job.state, 'unknown')
  await sleep(200)
  const later = await request('GET', 'jobs?kind=triage&subject=esc-1')
  assert.equal(later.body.job.state, 'unknown')
})

test('a finished triage job returns its named result and no human card', async (t) => {
  const { request } = await signedHost(t)
  await request('POST', 'triage/evaluate', { escalationId: 'esc-1' })
  const job = await settle(request, 'triage', 'esc-1')
  assert.equal(job.state, 'done')
  assert.equal(job.result.escalationId, 'esc-1')
  assert.equal(job.result.classification, 'AUTO_RESOLVE')
  assert.doesNotMatch(JSON.stringify(job), /internal-card|humanCard/)
})

test('a failed provider refresh names its text once the job ends', async (t) => {
  const { f, request } = await signedHost(t)
  f.state.movedRefuse['providers/refresh'] = { status: 500, code: 'INTERNAL', message: 'boom' }
  await request('POST', 'providers/refresh', {})
  const job = await settle(request, 'refresh', 'all')
  assert.deepEqual(job, { state: 'failed', message: 'Core is unavailable.' })
})

test('a merge refusal shows Core reason cut to 300 characters', async (t) => {
  const { f, request } = await signedHost(t)
  f.state.movedRefuse['worktrees/action'] = {
    status: 400,
    code: 'MERGE_REJECTED',
    message: 'x'.repeat(400),
  }
  const started = await request('POST', 'worktrees/action', { action: 'merge', taskId: 'task-86' })
  assert.equal(started.body.job.state, 'running')
  const job = await settle(request, 'merge', 'task-86')
  assert.equal(job.state, 'failed')
  assert.equal(job.message.length, 300)
})

test('a remove refusal shows Core reason on the reply itself', async (t) => {
  const { f, request } = await signedHost(t)
  f.state.movedRefuse['worktrees/action'] = {
    status: 400,
    code: 'REMOVE_REJECTED',
    message: 'Uncommitted work is in the worktree.',
  }
  const reply = await request('POST', 'worktrees/action', { action: 'remove', taskId: 'task-86' })
  assert.equal(reply.status, 422)
  assert.equal(reply.body.error, 'Uncommitted work is in the worktree.')
})

test('a job poll without a job is unknown, and bad job queries are 400', async (t) => {
  const { request } = await signedHost(t)
  const none = await request('GET', 'jobs?kind=merge&subject=task-99')
  assert.deepEqual(none.body.job, { state: 'unknown' })
  assert.equal((await request('GET', 'jobs?kind=other&subject=task-99')).status, 400)
  assert.equal((await request('GET', 'jobs?kind=merge')).status, 400)
})

test('benchmark and provider starts refuse extra fields before Core is called', async (t) => {
  const { f, request } = await signedHost(t)
  assert.equal((await request('POST', 'benchmarks/run', { force: true })).status, 400)
  assert.equal((await request('POST', 'providers/refresh', { all: true })).status, 400)
  assert.equal(f.state.moved.length, 0)
})

test('a benchmark summary keeps the value, target, verdict and counts of each measure, and no more', async (t) => {
  const { request } = await signedHost(t)
  const { body } = await request('GET', 'benchmarks/summary')
  assert.deepEqual(body.measures, [{
    id: 'speed', value: 0.8, target: 0.9, last: 0.7, verdict: 'below', checked: 5, needed: 2,
  }])
})

test('a digest undo reply says what the undo restores and when, and never sends before', async (t) => {
  const { request } = await signedHost(t)
  const { body } = await request('POST', 'digest/undo', { id: 'dig-1' })
  assert.equal(body.entry.undo.restores, 'The approval of lesson-1')
  assert.equal(typeof body.entry.undo.undoneAt, 'string')
  assert.doesNotMatch(JSON.stringify(body), /contract text|before/)
})

// Core's named 5xx codes each get their own text, so none reads as unavailable.
const namedFailures = [
  ['digest/seen', 'DIGEST_UNREADABLE', 'Core could not read the review digest.'],
  ['tasks/release', 'PLAN_UNREADABLE', 'Core could not read the master plan.'],
]
for (const [path, code, text] of namedFailures) {
  test(`${path} with Core's ${code} 5xx answers its own text, not unavailable`, async (t) => {
    const { f, request } = await signedHost(t)
    f.state.movedRefuse[path] = { status: 500, code, message: 'internal detail' }
    const body = path === 'digest/seen' ? { ids: 'all' } : { taskId: 'task-89' }
    const reply = await request('POST', path, body)
    assert.equal(reply.status, 422)
    assert.equal(reply.body.error, text)
  })
}

test('a benchmark run that Core reports as BENCHMARK_FAILED names that failure in its job', async (t) => {
  const { f, request } = await signedHost(t)
  f.state.movedRefuse['benchmarks/run'] = { status: 500, code: 'BENCHMARK_FAILED', message: 'x' }
  await request('POST', 'benchmarks/run', {})
  const job = await settle(request, 'benchmarks', 'project')
  assert.deepEqual(job, { state: 'failed', message: 'The benchmark run failed. Check the terminal.' })
})

test('a provider refresh with an unreachable credential store names that store, not Core', async (t) => {
  const { f, request } = await signedHost(t)
  f.state.movedRefuse['providers/refresh'] = {
    status: 500, code: 'CREDENTIAL_STORE_UNAVAILABLE', message: 'x',
  }
  await request('POST', 'providers/refresh', {})
  const job = await settle(request, 'refresh', 'all')
  assert.deepEqual(job, {
    state: 'failed',
    message: 'Core cannot reach the system credential store on this computer.',
  })
})

test('a 5xx with no known code is still Core is unavailable', async (t) => {
  const { f, request } = await signedHost(t)
  f.state.movedRefuse['digest/seen'] = { status: 500, code: 'SOMETHING_NEW', message: 'x' }
  const reply = await request('POST', 'digest/seen', { ids: 'all' })
  assert.equal(reply.status, 503)
  assert.equal(reply.body.error, 'Core is unavailable.')
})

// A local server stands in for Core: it forwards to the fixture's Core and breaks one write.
async function brokenCore(t, f, route, fault) {
  const real = f.core.origin
  const writes = []
  const proxy = createServer(async (req, res) => {
    const chunks = []
    for await (const chunk of req) chunks.push(chunk)
    res.setHeader('Connection', 'close')
    if (req.url === '/api/pipeline/' + route) {
      writes.push(req.url)
      if (fault === 'reset') return req.socket.destroy()
      if (fault === 'half') {
        res.write('{"ok"')
        return res.destroy()
      }
      if (fault === 'text') return res.writeHead(200, { 'Content-Type': 'text/plain' }).end('Done, maybe.')
    }
    const upstream = await fetch(real + req.url, {
      method: req.method,
      headers: { 'Content-Type': 'application/json', Cookie: req.headers.cookie },
      body: chunks.length ? Buffer.concat(chunks) : undefined,
      redirect: 'error',
    })
    res.writeHead(upstream.status, { 'Content-Type': 'application/json' }).end(await upstream.text())
    if (fault === 'refused' && req.url === '/api/pipeline/session') proxy.close()
  })
  await new Promise((resolve) => proxy.listen(0, '127.0.0.1', resolve))
  t.after(() => proxy.listening && proxy.close())
  f.core.origin = 'http://127.0.0.1:' + proxy.address().port
  return writes
}

for (const fault of ['reset', 'half', 'text']) {
  test(`a direct write whose answer breaks (${fault}) is core-timeout, never a failure`, async (t) => {
    const { f, request } = await signedHost(t)
    const writes = await brokenCore(t, f, 'tasks/release', fault)
    const reply = await request('POST', 'tasks/release', { taskId: 'task-89' })
    assert.equal(reply.status, 504)
    assert.equal(reply.body.code, 'core-timeout')
    assert.equal(writes.length, 1)
  })

  test(`a job whose answer breaks (${fault}) is unknown, never failed`, async (t) => {
    const { f, request } = await signedHost(t)
    await brokenCore(t, f, 'providers/refresh', fault)
    await request('POST', 'providers/refresh', {})
    const job = await settle(request, 'refresh', 'all')
    assert.deepEqual(job, { state: 'unknown' })
  })
}

test('a direct write with Core refusing the connection is core-unavailable', async (t) => {
  const { f, request } = await signedHost(t)
  await brokenCore(t, f, 'tasks/release', 'refused')
  const reply = await request('POST', 'tasks/release', { taskId: 'task-89' })
  assert.equal(reply.status, 503)
  assert.equal(reply.body.code, 'core-unavailable')
})

test('a job with Core refusing the connection is failed', async (t) => {
  const { f, request } = await signedHost(t)
  await brokenCore(t, f, 'providers/refresh', 'refused')
  await request('POST', 'providers/refresh', {})
  const job = await settle(request, 'refresh', 'all')
  assert.deepEqual(job, { state: 'failed', message: 'Core is unavailable.' })
})
