import { test } from 'node:test'
import { createServer, request as httpRequest } from 'node:http'
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
import { fixture, finishedActivity } from './fixture.ts'
import { Core, checkCoreVersion, readProjectName, signInAgain } from '../host/core.ts'
import { studioHost } from '../host/server.ts'
import { STUDIO_API_VERSION, tasksResponse } from '../../src/modules/studio-api/index.ts'
import { Sessions, linkMessage } from '../host/sessions.ts'
import { ownerRequests, projectData } from '../host/project.ts'
import { changes } from '../src/live/summary.ts'
import { STUDIO_CLIENT } from '../src/live/contract.ts'

const client = String(STUDIO_CLIENT)
const fingerprint = (stamp) => createHash('sha256').update(stamp).digest('hex')

async function host(t, options) {
  const f = await fixture(options)
  t.after(f.close)
  let cookie = ''
  const request = (path, payload, headers = {}) =>
    fetch(f.address + '/api/' + path, {
      method: payload ? (path === 'model' ? 'PUT' : 'POST') : 'GET',
      headers: {
        origin: f.address,
        'Content-Type': 'application/json',
        'X-Studio': '1',
        'X-Studio-Client': client,
        cookie,
        ...headers,
      },
      body: payload ? JSON.stringify(payload) : undefined,
    })
  async function signIn(owner) {
    const response = await fetch(f.issueLink(owner), { redirect: 'manual' })
    assert.equal(response.status, 303)
    const setCookie = response.headers.get('set-cookie')
    assert.match(setCookie, /HttpOnly; SameSite=Strict/)
    cookie = setCookie.split(';')[0]
  }
  return { ...f, request, signIn }
}

test('a sign-in link works until the host stops, and each use opens a session', (t) => {
  t.mock.timers.enable({ apis: ['Date'] })
  const sessions = new Sessions()
  const link = sessions.issueLink()
  const first = sessions.acceptLink(link)
  const second = sessions.acceptLink(link)
  assert.notEqual(first, second)
  t.mock.timers.tick(60 * 60 * 1000)
  assert.equal(sessions.issueLink(), link)
  assert.ok(sessions.acceptLink(link))
  assert.ok(sessions.lookup(first))
  sessions.clear()
  assert.equal(sessions.lookup(second), undefined)
  assert.throws(() => sessions.acceptLink(link), { status: 401 })
})

test('the owner link opens owner sessions and the read-only link opens read-only ones', () => {
  const sessions = new Sessions()
  const owner = sessions.lookup(sessions.acceptLink(sessions.issueLink('grant')))
  const viewer = sessions.lookup(sessions.acceptLink(sessions.issueLink()))
  assert.equal(owner.ownerCookie, 'grant')
  assert.equal(viewer.ownerCookie, undefined)
})

function getFrom(url, host) {
  const { port, pathname, search } = new URL(url)
  const options = { host: '127.0.0.1', port, path: pathname + search, headers: { host } }
  return new Promise((resolve, reject) => {
    const req = httpRequest(options, (res) => {
      res.resume()
      resolve(res)
    })
    req.on('error', reject)
    req.end()
  })
}

test('a sign-in link works twice from 127.0.0.1 and from localhost', async (t) => {
  const f = await fixture()
  t.after(f.close)
  const link = f.issueLink(true)
  const port = new URL(link).port
  const first = await fetch(link, { redirect: 'manual' })
  assert.equal(first.status, 303)
  const second = await getFrom(link, 'localhost:' + port)
  assert.equal(second.statusCode, 303)
  assert.match(second.headers['set-cookie'][0], /^studio_session_\d+=[0-9a-f]{64}; /)
  const again = await fetch(link, { redirect: 'manual' })
  assert.equal(again.status, 303)
})

test('a signed-in browser that opens the link goes to / and gets no new session', async (t) => {
  const f = await fixture()
  t.after(f.close)
  const link = f.issueLink(true)
  const first = await fetch(link, { redirect: 'manual' })
  const cookie = first.headers.get('set-cookie').split(';')[0]
  const again = await fetch(link, { redirect: 'manual', headers: { cookie } })
  assert.equal(again.status, 303)
  assert.equal(again.headers.get('location'), '/')
  assert.equal(again.headers.get('set-cookie'), null)
})

test('a link from an earlier start gets 401 and the earlier-start page', async (t) => {
  const f = await fixture()
  t.after(f.close)
  const old = f.issueLink(false)
  await f.restartHost()
  const stale = await fetch(old, { redirect: 'manual' })
  assert.equal(stale.status, 401)
  assert.match(await stale.text(), /This link is from an earlier start of Studio\./)
  const fresh = await fetch(f.issueLink(false), { redirect: 'manual' })
  assert.equal(fresh.status, 303)
})

test('the host restricts endpoints and credentials, including after it stops sessions', async (t) => {
  const { sessions, request, signIn } = await host(t)
  assert.equal((await request('snapshot')).status, 401)
  await signIn(false)
  assert.equal((await request('snapshot', undefined, { 'X-Studio': '' })).status, 403)
  assert.equal((await request('model', {})).status, 403)
  assert.equal((await request('pipeline/tasks')).status, 404)
  const response = await request('snapshot')
  assert.equal(response.headers.get('cache-control'), 'no-store')
  const payload = await response.json()
  assert.equal(payload.canEdit, false)
  assert.equal(payload.snapshot.models.length, 0)
  assert.equal(payload.snapshot.requests.length, 0)
  assert.equal(payload.snapshot.events[0].task, 'task-87')
  assert.equal(payload.snapshot.lanes[0].step, 'Editing files')
  assert.doesNotMatch(
    JSON.stringify(payload),
    /internal-only|private\/path|raw tool|sensitive-session|nativ_studio_key/,
  )
  sessions.clear()
  assert.equal((await request('snapshot')).status, 401)
})

test('stopped runs and criterion decisions stay history and never count as active', async (t) => {
  const { state, request, signIn } = await host(t)
  await signIn(false)
  const before = await (await request('snapshot')).json()
  Object.assign(state, finishedActivity())
  const response = await request('snapshot')
  const { snapshot } = await response.json()
  assert.deepEqual(
    snapshot.lanes.map((l) => l.id),
    before.snapshot.lanes.map((l) => l.id),
  )
  assert.equal(snapshot.lanes.length, 2)
  const byTask = Object.fromEntries(snapshot.past.map((p) => [p.task, p]))
  assert.equal(byTask['task-86'].result, 'Completed')
  assert.equal(byTask['task-86'].model, 'gpt-4.1')
  assert.equal(byTask['task-86'].effort, 'low')
  assert.equal(byTask['task-89'].result, 'Aborted')
  assert.equal(byTask['task-89'].model, null)
  assert.equal(byTask['task-89'].effort, null)
  assert.equal(byTask['task-91'].result, 'Stopped')
  const decisions = Object.fromEntries(snapshot.verdicts.map((v) => [v.criterion, v]))
  assert.equal(decisions['AC-01'].result, 'pass')
  assert.equal(decisions['AC-01'].task, 'task-86')
  assert.equal(decisions['AC-01'].actor, null)
  assert.equal(decisions['AC-02'].result, 'fail')
  assert.equal(decisions['AC-02'].actor, null)
  assert.equal(decisions['AC-03'].actor, 'verifier')
  assert.equal(snapshot.tasks.find((x) => x.id === 'task-86').status, 'Done')
  assert.doesNotMatch(JSON.stringify(snapshot), /sensitive-|cli:|worker-7|terminal|raw tool/)
})

test('a stopped subagent run with no recorded role keeps its role null', async (t) => {
  const { state, request, signIn } = await host(t)
  await signIn(false)
  const activity = finishedActivity()
  activity.lanes = activity.lanes.map((l) => ({ ...l, kind: 'subagent', role: null }))
  Object.assign(state, activity)
  const { snapshot } = await (await request('snapshot')).json()
  assert.equal(snapshot.past.length, 3)
  for (const run of snapshot.past) assert.equal(run.role, null)
})

test('only an authenticated owner can make narrow, fresh, supported model changes', async (t) => {
  const { state, request, signIn } = await host(t)
  await signIn(true)
  const before = await (await request('snapshot')).json()
  const expected = { role: 'worker', ...state.current }
  const next = { role: 'worker', provider: 'claude-cli', model: 'sonnet', effort: 'medium' }
  assert.equal(before.canEdit, true)
  assert.equal(before.snapshot.models.length, 2)
  assert.equal((await request('model', { expected, next, settings: {} })).status, 400)
  assert.equal(
    (await request('model', { expected, next: { ...expected, model: 'private-locked' } })).status,
    422,
  )
  assert.equal((await request('model', { expected, next: { ...next, effort: 'max' } })).status, 422)
  assert.equal((await request('model', { expected, next })).status, 200)
  assert.equal((await request('model', { expected, next })).status, 409)
  const after = await (await request('snapshot')).json()
  assert.equal(after.snapshot.lanes[0].model, 'gpt-5.2')
  assert.equal(after.snapshot.tasks.find((t) => t.id === 'task-90').planned, 'sonnet')
  assert.match(changes(before.snapshot, after.snapshot), /1 model change/)
  state.human = false
  assert.equal((await request('model', { expected: next, next: expected })).status, 403)
  state.human = true
  state.project = 'another project'
  assert.equal((await request('model', { expected: next, next: expected })).status, 409)
  assert.equal(state.writes, 1)
  assert.equal(state.unauthorizedWrites, 0)
})

test('malformed projects fail closed and sensitive details stay on the host', () => {
  assert.throws(() => projectData(tasksResponse.parse({ ok: true })))
  const task = {
    id: 'task-1',
    title: 'Deploy changes',
    notes: 'See https://example.com/private',
    status: 'blocked',
    isAvailable: false,
    recommendedModel: null,
  }
  const plan = (id = 'task-1') => ({
    ok: true,
    projectName: 'Project',
    overallStatus: null,
    activeMilestoneId: null,
    milestones: [
      { id: 'm1', name: 'Launch', status: 'in_progress', progressPercentage: 0, tasks: [{ ...task, id }] },
    ],
  })
  assert.throws(() => projectData(tasksResponse.parse(plan('bad id!'))), /task id/)
  const result = projectData(tasksResponse.parse(plan()))
  assert.throws(() => projectData(tasksResponse.parse({ ...plan(), projectName: null })), /project name/)
  assert.doesNotMatch(result.tasks[0].reason, /example.com/)
})

test('provider access prompts carry only the task reference and generic advice', () => {
  const at = new Date().toISOString()
  const requests = ownerRequests(
    {
      ok: true,
      cards: [
        {
          id: 'access-1',
          kind: 'provider_auth',
          taskIds: ['task-1'],
          raisedAt: at,
          message: 'internal-only',
        },
        { id: 'access-2', kind: 'locked_model', taskIds: ['task-2'], raisedAt: at, resolvedAt: at },
      ],
    },
    {
      ok: true,
      escalations: [
        {
          id: 'esc-1',
          taskId: 'task-1',
          type: 'missing_credential',
          status: 'pending_review',
          timestamp: at,
          summary: 'internal-only',
        },
      ],
    },
    {
      plan: tasksResponse.parse({ ok: true, projectName: 'x', overallStatus: 'in_progress', activeMilestoneId: 'm1', milestones: [] }),
      changes: { ok: true, changes: [], human: true },
      learnings: { ok: true, learnings: [] },
    },
  )
  assert.equal(requests.length, 2)
  assert.doesNotMatch(JSON.stringify(requests), /internal-only|task-2/)
})

test('only the loopback names answer; any other Host gets 403', async (t) => {
  const f = await fixture()
  t.after(f.close)
  const port = new URL(f.address).port
  const headers = { 'x-studio': '1', 'x-studio-client': client }
  for (const host of ['studio.example.internal', '192.168.1.20:' + port, '127.0.0.1:1']) {
    const response = await send(f.address, { ...headers, host, origin: 'http://' + host }, '/api/snapshot')
    assert.equal(response.status, 403, host)
  }
  const loopback = await send(f.address, { ...headers, host: 'localhost:' + port }, '/api/snapshot')
  assert.equal(loopback.status, 401)
})

test('an expired grant or revocation during owner authorization stops a write', async (t) => {
  const { state, core, sessions, signIn, request } = await host(t)
  await signIn(true)
  const expected = { role: 'worker', ...state.current }
  const next = { role: 'worker', provider: 'claude-cli', model: 'sonnet', effort: 'medium' }
  const human = core.human.bind(core)
  core.human = async (cookie) => {
    const authorized = await human(cookie)
    sessions.clear()
    return authorized
  }
  assert.equal((await request('model', { expected, next })).status, 403)
  assert.equal(state.writes, 0)
})

test('the host proceeds with a compatible Core and refuses another major', async (t) => {
  const [major] = STUDIO_API_VERSION.split('.').map(Number)
  const ok = await fixture({ version: major + '.99.0' })
  t.after(ok.close)
  assert.equal(await checkCoreVersion(ok.core.origin), major + '.99.0')
  const other = await fixture({ version: major + 1 + '.0.0' })
  t.after(other.close)
  await assert.rejects(
    checkCoreVersion(other.core.origin),
    (err) =>
      err.message.includes(major + 1 + '.0.0') &&
      err.message.includes(STUDIO_API_VERSION) &&
      /Update nativ/.test(err.message),
  )
})

test('the host refuses a Core without a version route', async (t) => {
  const f = await fixture({ omitVersion: true })
  t.after(f.close)
  await assert.rejects(
    checkCoreVersion(f.core.origin),
    (err) => err.message.includes('/api/pipeline/version') && /Update nativ/.test(err.message),
  )
})

test('an invalid Core response names the route instead of crashing the host', async (t) => {
  const { state, request, signIn } = await host(t)
  await signIn(false)
  assert.equal((await request('snapshot')).status, 200)
  for (const route of ['tasks', 'attention', 'activity', 'escalations', 'plan-changes', 'learnings']) {
    state.broken = route
    const response = await request('snapshot')
    assert.equal(response.status, 502)
    assert.match((await response.json()).error, new RegExp('GET /api/pipeline/' + route))
  }
  state.broken = undefined
  assert.equal((await request('snapshot')).status, 200)
})

test('startup names the tasks route when Core sends a bad shape', async (t) => {
  const f = await fixture()
  t.after(f.close)
  assert.equal(await readProjectName(f.core.origin), 'nativ')
  f.state.broken = 'tasks'
  await assert.rejects(
    readProjectName(f.core.origin),
    (err) =>
      err.message.includes('GET /api/pipeline/tasks') && !err.message.includes('--core-port'),
  )
  f.close()
  await assert.rejects(readProjectName(f.core.origin), /check --core-port/)
})

test('a bad settings or providers shape names the route', async (t) => {
  for (const route of ['settings', 'providers']) {
    const { state, request, signIn } = await host(t)
    await signIn(route === 'providers')
    state.broken = route
    const response = await request('snapshot')
    assert.equal(response.status, 502, route)
    assert.match((await response.json()).error, new RegExp('GET /api/pipeline/' + route))
  }
})

test('a settings or providers outage keeps the dashboard and logs the route once', async (t) => {
  const lines = []
  t.mock.method(process.stderr, 'write', (line) => lines.push(String(line)))
  for (const route of ['settings', 'providers']) {
    lines.length = 0
    const { state, core, request, signIn } = await host(t)
    await signIn(true)
    const read = async () => {
      core.info = undefined
      core.providerRead = undefined
      const response = await request('snapshot')
      assert.equal(response.status, 200, route)
      return (await response.json()).snapshot
    }
    const logged = () => lines.filter((l) => l.includes('GET /api/pipeline/' + route))
    state.failing.add(route)
    const degraded = await read()
    assert.equal(route === 'settings' ? degraded.roles.length : degraded.models.length, 0, route)
    assert.equal(logged().length, 1, route)
    assert.match(logged()[0], /failed/)
    await read()
    assert.equal(logged().length, 1, route)
    state.failing.delete(route)
    const healthy = await read()
    assert.equal(route === 'settings' ? healthy.roles.length > 0 : true, true)
    assert.equal(logged().length, 2, route)
    assert.match(logged()[1], /recovered/)
  }
})

test('a viewer snapshot answers with its roles while the providers route never answers', async (t) => {
  const { state, request, signIn } = await host(t, { hang: ['providers'] })
  await signIn(false)
  const response = await request('snapshot')
  assert.equal(response.status, 200)
  const { snapshot } = await response.json()
  assert.ok(snapshot.roles.length > 0)
  assert.ok(state.settingsQueries.length > 0)
  assert.ok(state.settingsQueries.every((query) => query === '?check=0'))
})

test('an owner snapshot answers while the providers route is still pending', async (t) => {
  const { request, signIn } = await host(t, { hang: ['providers'] })
  await signIn(true)
  const response = await request('snapshot')
  assert.equal(response.status, 200)
  const payload = await response.json()
  assert.equal('providers' in payload, false)
  assert.equal(payload.canEdit, false)
  assert.deepEqual(payload.snapshot.models, [])
  assert.ok(payload.snapshot.roles.length > 0)
})

test('a later provider refresh keeps the last known models until the new list arrives', async (t) => {
  const { core, request, signIn } = await host(t)
  await signIn(true)
  const before = await (await request('snapshot')).json()
  assert.equal(before.canEdit, true)
  const realFetch = globalThis.fetch
  let release
  const gate = new Promise((resolve) => {
    release = resolve
  })
  interceptCore(t, core, (url) => {
    if (!url.includes('/providers')) return undefined
    return gate.then(async () => {
      const reply = await (await realFetch(url)).json()
      reply.providers[0].models.push({ id: 'gpt-6', label: 'GPT 6', efforts: ['low'], tier: null, locked: false })
      return Response.json(reply)
    })
  })
  core.providerRead.at = 0
  const during = await (await request('snapshot')).json()
  assert.equal(during.providers, 'ok')
  assert.equal(during.canEdit, true)
  assert.equal(during.snapshot.models.length, 2)
  release()
  let after = during
  for (let i = 0; i < 200 && after.snapshot.models.length !== 3; i++) {
    await new Promise((resolve) => setTimeout(resolve, 25))
    after = await (await request('snapshot')).json()
  }
  assert.equal(after.snapshot.models.length, 3)
  assert.ok(after.snapshot.models.some((model) => model.id === 'gpt-6'))
})

async function proofHost(t, options = {}) {
  const key = 'a'.repeat(64)
  const calls = []
  const proof = {
    ok: true,
    task: 'task-7',
    attempt: '2026-12-21T10_00_00.000Z',
    criteria: options.criteria ?? [
      {
        id: 'AC-01',
        text: 'Locks out',
        outcome: 'review',
        reason: null,
        stale: false,
        artifacts: [{ check: 'login', kind: 'screenshot', file: 'shot.png', bytes: 4 }],
      },
    ],
  }
  const source = createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1')
    calls.push(req.method + ' ' + url.pathname + url.search)
    const human = req.headers.cookie === 'nativ_studio_key=' + key
    const route = url.pathname.replace('/api/pipeline/', '')
    res.setHeader('Content-Type', 'application/json')
    if (route === 'session') return res.end(JSON.stringify({ ok: true, human }))
    if (route === 'tasks')
      return res.end(
        JSON.stringify({
          ok: true,
          projectName: 'nativ',
          overallStatus: 'in_progress',
          activeMilestoneId: null,
          milestones: [],
        }),
      )
    if (route === 'proofs') {
      options.onProofs?.()
      return res.end(JSON.stringify(options.broken ? { ok: true } : proof))
    }
    if (route === 'proofs/artifact') {
      res.setHeader('Content-Type', 'text/html')
      return res.end('<b>x</b>')
    }
    if (route === 'proofs/decide')
      return res.end(
        JSON.stringify({ ok: true, task: 'task-7', criterion: 'AC-01', result: 'pass', message: 'ok' }),
      )
    res.writeHead(404).end('{}')
  })
  await new Promise((resolve) => source.listen(0, '127.0.0.1', resolve))
  const core = new Core(source.address().port, 'nativ')
  const grant = await core.authorize('http://127.0.0.1:' + source.address().port + '/?key=' + key)
  const sessions = new Sessions()
  const server = studioHost({ core, sessions, dist: '.' })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  t.after(() => {
    for (const s of [server, source]) {
      s.close()
      s.closeAllConnections()
    }
  })
  const address = 'http://127.0.0.1:' + server.address().port
  let cookie = ''
  const request = (path, payload) =>
    fetch(address + '/api/' + path, {
      method: payload ? 'POST' : 'GET',
      headers: {
        origin: address,
        'Content-Type': 'application/json',
        'X-Studio': '1',
        'X-Studio-Client': client,
        cookie,
      },
      body: payload ? JSON.stringify(payload) : undefined,
    })
  async function signIn(owner, ownerCookie = grant) {
    const link = address + '/api/open?token=' + sessions.issueLink(owner ? ownerCookie : undefined)
    const response = await fetch(link, { redirect: 'manual' })
    cookie = response.headers.get('set-cookie').split(';')[0]
  }
  return { request, signIn, calls, sessions }
}

const file = 'proof-file?task=task-7&attempt=2026-12-21T10_00_00.000Z&check=login&file=shot.png'

test('a paired owner reads a proof and its file; others are refused', async (t) => {
  const { request, signIn, calls } = await proofHost(t)
  assert.equal((await request('proofs?task=task-7')).status, 401)
  await signIn(false)
  assert.equal((await request('proofs?task=task-7')).status, 403)
  assert.equal((await request(file)).status, 403)
  assert.equal((await request('proofs/decide', {})).status, 403)
  await signIn(true)
  const proof = await (await request('proofs?task=task-7')).json()
  assert.equal(proof.criteria[0].review, true)
  assert.deepEqual(proof.criteria[0].artifacts[0], {
    check: 'login',
    kind: 'screenshot',
    name: 'shot.png',
    size: 4,
  })
  const served = await request(file)
  assert.equal(served.status, 200)
  assert.equal(served.headers.get('content-type'), 'image/png')
  assert.equal(served.headers.get('x-content-type-options'), 'nosniff')
  const body = { task: 'task-7', criterion: 'AC-01', result: 'pass' }
  assert.equal((await request('proofs/decide', { ...body, result: 'maybe' })).status, 400)
  assert.equal((await request('proofs/decide', body)).status, 200)
  assert.ok(calls.includes('POST /api/pipeline/proofs/decide'))
})

test('odd identifiers and file names are refused before Core is called', async (t) => {
  const { request, signIn, calls } = await proofHost(t)
  await signIn(true)
  const proofCalls = () => calls.filter((call) => !call.includes('/session')).length
  const before = proofCalls()
  for (const bad of [
    'proofs?task=..%2Fx',
    'proofs?task=a%20b',
    'proofs',
    file.replace('shot.png', '..%2Fshot.png'),
    file.replace('shot.png', 'shot.html'),
    file.replace('check=login', 'check=a%2Fb'),
    file.replace('attempt=2026-12-21T10_00_00.000Z', 'attempt=..'),
  ])
    assert.equal((await request(bad)).status, 400, bad)
  const odd = { task: '../x', criterion: 'AC-01', result: 'pass' }
  assert.equal((await request('proofs/decide', odd)).status, 400)
  assert.equal(proofCalls(), before)
})

test('a proof that breaks the shared schema names the route', async (t) => {
  const { request, signIn } = await proofHost(t, { broken: true })
  await signIn(true)
  const response = await request('proofs?task=task-7')
  assert.equal(response.status, 502)
  assert.match((await response.json()).error, /GET \/api\/pipeline\/proofs/)
})

test('manual criteria open for a decision only while pending or stale', async (t) => {
  const row = (id, outcome, stale, extra) => ({ id, text: id, outcome, reason: null, stale, artifacts: [], ...extra })
  const criteria = [
    row('pending', 'review', false, { manualReview: true }),
    row('stale-manual', 'stale', true, { manualReview: true }),
    row('stale-check', 'stale', true, { manualReview: false }),
    row('decided', 'passed', false, { manualReview: true }),
    row('failed-decided', 'failed', false, { manualReview: true }),
  ]
  const { request, signIn } = await proofHost(t, { criteria })
  await signIn(true)
  const proof = await (await request('proofs?task=task-7')).json()
  const flags = Object.fromEntries(proof.criteria.map((c) => [c.id, c.review]))
  assert.deepEqual(flags, {
    pending: true,
    'stale-manual': true,
    'stale-check': false,
    decided: false,
    'failed-decided': false,
  })
})

test('an older Core without manualReview keeps pending reviews and never guesses stale ones', async (t) => {
  const row = (id, outcome, stale, reason) => ({ id, text: id, outcome, reason, stale, artifacts: [] })
  const criteria = [
    row('pending', 'review', false, null),
    row('stale-decision', 'stale', true, 'The code or the check changed since the decision; decide again.'),
    row('stale-check', 'stale', true, 'The code or the check changed since it ran; verify again.'),
  ]
  const { request, signIn } = await proofHost(t, { criteria })
  await signIn(true)
  const proof = await (await request('proofs?task=task-7')).json()
  assert.deepEqual(
    proof.criteria.map((c) => c.review),
    [true, false, false],
  )
})

test('proof metadata asks for sign-in again when the session ends during the read', async (t) => {
  const hooks = { endSession: () => {} }
  const { request, signIn, sessions } = await proofHost(t, {
    onProofs: () => hooks.endSession(),
  })
  await signIn(true)
  hooks.endSession = () => sessions.clear()
  const response = await request('proofs?task=task-7')
  assert.equal(response.status, 401)
  assert.equal((await response.json()).error, signInAgain)
})

test('proof metadata is refused once owner authorization expires', async (t) => {
  const { request, signIn, calls } = await proofHost(t)
  await signIn(true)
  assert.equal((await request('proofs?task=task-7')).status, 200)
  await signIn(true, 'nativ_studio_key=' + 'f'.repeat(64))
  const before = calls.filter((call) => call.includes('/proofs')).length
  const response = await request('proofs?task=task-7')
  assert.equal(response.status, 403)
  assert.match(
    (await response.json()).error,
    /Sign in again to make changes\. Run nativ studio in your project folder\./,
  )
  assert.equal(calls.filter((call) => call.includes('/proofs')).length, before)
})

test('the inbox holds every source with sensitivity, match, change, impact and history', async (t) => {
  const { state, core, close } = await fixture()
  t.after(close)
  const at = new Date().toISOString()
  state.escalations[0].classification = 'REQUIRE_HUMAN_DECISION'
  state.escalations.push(
    {
      id: 'esc-2',
      taskId: 'task-404',
      type: 'architectural_ambiguity',
      classification: 'REQUIRE_HUMAN_DECISION',
      status: 'pending_review',
      timestamp: at,
      summary: 'Gone task needs a key.',
    },
    {
      id: 'esc-3',
      taskId: 'task-90',
      type: 'dependency_conflict',
      classification: 'AUTO_RESOLVE',
      status: 'pending_review',
      timestamp: at,
    },
  )
  state.changes.push(
    {
      id: 'chg-1',
      status: 'proposed',
      taskId: 'task-90',
      change: { addDependencies: ['task-86'], drop: { reason: 'Replaced' } },
      reason: 'Order the work.',
      createdAt: at,
      seen: 'stamp-1',
      check: { ok: true, reason: null },
      effects: { rewired: [{}, {}] },
    },
    {
      id: 'chg-2',
      status: 'approved',
      taskId: 'task-90',
      change: {},
      reason: 'Old',
      createdAt: at,
      decidedAt: at,
      decidedBy: 'owner',
    },
  )
  state.learnings.push(
    { id: 'les-1', status: 'proposed', insight: 'Run the check first.', createdAt: at, seen: 'stamp-2' },
    { id: 'les-2', status: 'rejected', insight: 'Old.', createdAt: at, decidedAt: at, seen: 'x' },
  )
  const snapshot = await core.snapshot()
  const byId = Object.fromEntries(snapshot.requests.map((r) => [r.id, r]))
  assert.deepEqual(Object.keys(byId).sort(), ['lesson/les-1', 'plan/chg-1', 'review/esc-1', 'review/esc-2'])
  assert.equal(byId['review/esc-1'].matched, true)
  assert.equal(byId['lesson/les-1'].bulk, true)
  assert.equal(byId['plan/chg-1'].bulk, false)
  assert.equal(byId['review/esc-1'].bulk, false)
  assert.equal(byId['review/esc-2'].matched, false)
  assert.equal(byId['review/esc-2'].title, 'Gone task needs a key.')
  assert.equal(byId['review/esc-2'].sensitive, true)
  assert.equal(byId['plan/chg-1'].sensitive, true)
  assert.match(byId['plan/chg-1'].change, /Add dependencies: task-86/)
  assert.match(byId['plan/chg-1'].impact, /2 other tasks/)
  assert.equal(byId['plan/chg-1'].version, fingerprint('stamp-1'))
  assert.equal(byId['lesson/les-1'].source, 'lesson')
  assert.equal(byId['lesson/les-1'].sensitive, false)
  assert.deepEqual(snapshot.history.map((h) => [h.id, h.decision, h.actor]).sort(), [
    ['lesson/les-2', 'rejected', null],
    ['plan/chg-2', 'approved', 'owner'],
  ])
  const history = Object.fromEntries(snapshot.history.map((h) => [h.id, h.tasks]))
  assert.deepEqual(history['plan/chg-2'], ['task-90'])
  assert.deepEqual(history['lesson/les-2'], [])
  const verify = Object.fromEntries(snapshot.tasks.map((x) => [x.id, x.verify]))
  assert.equal(verify['task-87'], 'npm test')
  assert.equal(verify['task-91'], null)
})

test('sensitivity comes from typed fields, never from summary or note words', async (t) => {
  const { state, core, close } = await fixture()
  t.after(close)
  const at = new Date().toISOString()
  const escalation = (id, type, summary) => ({
    id,
    taskId: 'task-404',
    type,
    classification: 'REQUIRE_HUMAN_DECISION',
    status: 'pending_review',
    timestamp: at,
    summary,
  })
  const change = (id, body) => ({
    id,
    status: 'proposed',
    taskId: 'task-90',
    change: body,
    reason: 'Needed',
    createdAt: at,
    seen: 'seen-' + id,
  })
  state.escalations.length = 0
  state.escalations.push(
    escalation('esc-a', 'dependency_conflict', "The worker can't access src/x.ts"),
    escalation('esc-b', 'missing_credential', 'Needs a key.'),
  )
  state.changes.push(
    change('chg-a', { notes: 'drop the old dropdown test' }),
    change('chg-b', { drop: { reason: 'obsolete' } }),
  )
  const snapshot = await core.snapshot()
  const byId = Object.fromEntries(snapshot.requests.map((r) => [r.id, r]))
  assert.equal(byId['review/esc-a'].sensitive, false)
  assert.equal(byId['review/esc-b'].sensitive, true)
  assert.equal(byId['plan/chg-a'].sensitive, false)
  assert.equal(byId['plan/chg-a'].bulk, true)
  assert.equal(byId['plan/chg-b'].sensitive, true)
})

test('retries and dependency waits never become requests', async (t) => {
  const { core, close } = await fixture()
  t.after(close)
  const snapshot = await core.snapshot()
  assert.equal(snapshot.requests.length, 0)
  assert.ok(snapshot.tasks.some((task) => task.waiting.length > 0))
})

async function reviewHost(t) {
  const h = await host(t)
  const at = new Date().toISOString()
  const escalation = (id, type, summary) => ({
    id,
    taskId: 'task-89',
    type,
    classification: 'REQUIRE_HUMAN_DECISION',
    status: 'pending_review',
    timestamp: at,
    summary,
    seen: 'seen-' + id,
  })
  const change = (id, body) => ({
    id,
    status: 'proposed',
    taskId: 'task-90',
    change: body,
    reason: 'Needed',
    createdAt: at,
    seen: 'seen-' + id,
  })
  const lesson = (id) => ({
    id,
    status: 'proposed',
    insight: 'Run the focused test first.',
    createdAt: at,
    seen: 'seen-' + id,
  })
  h.state.escalations.push(
    escalation('esc-2', 'dependency_conflict', 'Pick the older package.'),
    escalation('esc-3', 'schema_flaw', 'A column is missing.'),
  )
  h.state.changes.push(
    change('pc-1', { notes: 'Updated notes' }),
    change('pc-2', { addDependencies: ['task-87'] }),
    change('pc-3', { addTargetFiles: ['src/a.ts'] }),
    change('pc-4', { drop: { reason: 'obsolete' } }),
  )
  h.state.learnings.push(lesson('learn-1'), lesson('learn-2'))
  const reads = (path) => h.state.forwarded.filter((p) => p === path).length
  return { ...h, reads }
}

test('an owner approves or rejects one non-sensitive request and sees the task state', async (t) => {
  const { request, signIn, state, reads } = await reviewHost(t)
  await signIn(true)
  const approved = await (await request('decide', { id: 'review/esc-2', decision: 'approve', version: fingerprint('seen-esc-2') })).json()
  assert.deepEqual(approved.tasks, [{ id: 'task-89', state: 'waiting' }])
  assert.equal(reads('escalations/resolve'), 1)
  const rejected = await request('decide', { id: 'plan/pc-3', decision: 'reject', note: 'No', version: fingerprint('seen-pc-3') })
  assert.equal(rejected.status, 200)
  assert.deepEqual((await rejected.json()).tasks, [{ id: 'task-90', state: 'waiting' }])
  assert.equal(state.changes.find((c) => c.id === 'pc-3').status, 'rejected')
  const lesson = await request('decide', { id: 'lesson/learn-1', decision: 'approve', version: fingerprint('seen-learn-1') })
  assert.equal(lesson.status, 200)
  assert.equal(state.learnings.find((l) => l.id === 'learn-1').status, 'approved')
})

test('a changed escalation gives 409 with no write, and a Core 409 race stays 409', async (t) => {
  const { request, signIn, state } = await reviewHost(t)
  await signIn(true)
  const decide = (version) => request('decide', { id: 'review/esc-2', decision: 'approve', version })
  const missing = await decide(null)
  assert.equal(missing.status, 409)
  assert.match((await missing.json()).error, /This request changed/)
  const old = await decide('old')
  assert.equal(old.status, 409)
  assert.deepEqual(state.forwarded, [])
  const card = (await (await request('snapshot')).json()).snapshot.requests
    .find((r) => r.id === 'review/esc-2')
  assert.equal(card.version, fingerprint('seen-esc-2'))
  const row = state.escalations.find((e) => e.id === 'esc-2')
  // Core changes the record after the host read it, before the decision lands.
  Object.defineProperty(row, 'seen', {
    get: () => (state.forwarded.includes('escalations/resolve') ? 'seen-changed' : 'seen-esc-2'),
  })
  const race = await decide(fingerprint('seen-esc-2'))
  assert.equal(race.status, 409)
  assert.match((await race.json()).error, /This request changed. Review it again./)
  assert.equal(state.escalations.find((e) => e.id === 'esc-2').status, 'pending_review')
})

test('long pending lessons and plan changes load, and approving each sends the full stamp', async (t) => {
  const { request, signIn, state } = await host(t)
  await signIn(true)
  const at = new Date().toISOString()
  const lessonStamp = 'lesson stamp ' + 'x'.repeat(5000)
  const changeStamp = 'change stamp ' + 'y'.repeat(5000)
  state.learnings.push({
    id: 'les-long',
    status: 'proposed',
    insight: 'Keep the check.',
    createdAt: at,
    seen: lessonStamp,
  })
  state.changes.push({
    id: 'chg-long',
    status: 'proposed',
    taskId: 'task-90',
    change: { notes: 'Longer note' },
    reason: 'Needed',
    createdAt: at,
    seen: changeStamp,
  })
  const loaded = await request('snapshot')
  assert.equal(loaded.status, 200)
  const raw = await loaded.text()
  assert.equal(raw.includes(lessonStamp) || raw.includes(changeStamp), false)
  const byId = Object.fromEntries(JSON.parse(raw).snapshot.requests.map((r) => [r.id, r]))
  assert.equal(byId['lesson/les-long'].version, fingerprint(lessonStamp))
  assert.equal(byId['plan/chg-long'].version, fingerprint(changeStamp))
  const wrong = await request('decide', { id: 'lesson/les-long', decision: 'approve', version: fingerprint('old') })
  assert.equal(wrong.status, 409)
  assert.equal(state.learnings.find((l) => l.id === 'les-long').status, 'proposed')
  const lesson = await request('decide', { id: 'lesson/les-long', decision: 'approve', version: fingerprint(lessonStamp) })
  assert.equal(lesson.status, 200)
  assert.equal(state.learnings.find((l) => l.id === 'les-long').status, 'approved')
  const change = await request('decide', { id: 'plan/chg-long', decision: 'approve', version: fingerprint(changeStamp) })
  assert.equal(change.status, 200)
  assert.equal(state.changes.find((c) => c.id === 'chg-long').status, 'approved')
})

test('a failed snapshot names its reason once, without project values, and again after a change', async (t) => {
  const lines = []
  t.mock.method(process.stderr, 'write', (line) => lines.push(String(line)))
  const { request, signIn, state } = await host(t)
  await signIn(true)
  const logged = () => lines.filter((l) => l.includes('GET /api/snapshot'))
  state.escalations[0].id = 'esc 42 secret-token'
  assert.equal((await request('snapshot')).status, 503)
  assert.equal((await request('snapshot')).status, 503)
  assert.equal(logged().length, 1)
  assert.equal(logged()[0], 'Studio host: GET /api/snapshot failed: Core sent an unexpected escalation id\n')
  assert.doesNotMatch(logged()[0], /secret-token|esc 42/)
  state.escalations[0].id = 'esc-1'
  assert.equal((await request('snapshot')).status, 200)
  state.escalations[0].id = 'esc 43 other'
  assert.equal((await request('snapshot')).status, 503)
  assert.equal(logged().length, 2)
  assert.doesNotMatch(logged()[1], /other/)
})

test('sensitive, stale and viewer decisions never reach Core', async (t) => {
  const { request, signIn, state } = await reviewHost(t)
  await signIn(false)
  assert.equal((await request('decide', { id: 'lesson/learn-1', decision: 'approve', version: null })).status, 403)
  const bulk = [{ id: 'lesson/learn-1', version: fingerprint('seen-learn-1') }]
  assert.equal((await request('review/bulk', { items: bulk })).status, 403)
  await signIn(true)
  const refuse = async (body, status, message) => {
    const response = await request('decide', body)
    assert.equal(response.status, status, JSON.stringify(body))
    if (message) assert.match((await response.json()).error, message)
  }
  await refuse({ id: 'review/esc-3', decision: 'approve', version: null }, 403, /Review on this computer/)
  await refuse({ id: 'plan/pc-4', decision: 'approve', version: null }, 403, /Review on this computer/)
  await refuse({ id: 'access/card-1', decision: 'approve', version: null }, 403, /Review on this computer/)
  await refuse({ id: 'lesson/gone', decision: 'approve', version: null }, 409)
  await refuse({ id: 'lesson/learn-1', decision: 'approve', version: 'old' }, 409)
  await refuse({ id: 'lesson/learn-1', decision: 'approve' }, 400)
  await refuse({ id: 'lesson/learn-1', decision: 'maybe', version: null }, 400)
  await refuse({ id: 'task/learn-1', decision: 'approve', version: null }, 400)
  state.learnings[0].status = 'approved'
  await refuse({ id: 'lesson/learn-1', decision: 'approve', version: null }, 409)
  assert.deepEqual(state.forwarded, [])
})

test('bulk approval takes only low-risk items and undo reverses the batch', async (t) => {
  const { request, signIn, state } = await reviewHost(t)
  await signIn(true)
  const cards = (await (await request('snapshot')).json()).snapshot.requests
  const flags = Object.fromEntries(cards.map((r) => [r.id, r.bulk]))
  assert.deepEqual(
    [flags['lesson/learn-1'], flags['plan/pc-1'], flags['plan/pc-2'], flags['plan/pc-3'], flags['plan/pc-4']],
    [true, true, true, false, false],
  )
  const stamped = (ids) =>
    ids.map((id) => ({ id, version: cards.find((card) => card.id === id)?.version ?? null }))
  for (const ids of [
    ['plan/pc-3'],
    ['lesson/learn-1', 'review/esc-2'],
    ['lesson/learn-1', 'plan/pc-4'],
    ['access/card-1'],
  ])
    assert.ok([403, 422].includes((await request('review/bulk', { items: stamped(ids) })).status), ids.join())
  assert.equal((await request('review/bulk', { items: [{ id: 'lesson/gone', version: null }] })).status, 409)
  assert.equal((await request('review/bulk', { items: [] })).status, 400)
  const good = stamped(['lesson/learn-1', 'plan/pc-1', 'plan/pc-2'])
  const old = good.map((item, index) => (index === 1 ? { ...item, version: 'old' } : item))
  assert.equal((await request('review/bulk', { items: old })).status, 409)
  assert.deepEqual(state.forwarded, [])
  const done = await request('review/bulk', { items: good })
  assert.equal(done.status, 200)
  const outcome = await done.json()
  assert.deepEqual(outcome.approved, ['learn-1', 'pc-1', 'pc-2'])
  assert.equal(outcome.batchId, 'batch-1')
  assert.equal(state.changes.find((c) => c.id === 'pc-1').status, 'approved')
  const undone = await request('review/bulk/undo', { batchId: outcome.batchId })
  assert.equal(undone.status, 200)
  assert.deepEqual((await undone.json()).reverted, ['learn-1', 'pc-1', 'pc-2'])
  assert.equal(state.changes.find((c) => c.id === 'pc-1').status, 'proposed')
  assert.equal((await request('review/bulk/undo', { batchId: outcome.batchId })).status, 409)
  assert.equal((await request('review/bulk/undo', { batchId: 'batch-9' })).status, 404)
})

test('plan, agent and task controls are separate owner-only actions on their own Core routes', async (t) => {
  const { request, signIn, state } = await host(t)
  await signIn(false)
  for (const [path, body] of [
    ['plan', { action: 'run' }],
    ['agents/stop', {}],
    ['task', { action: 'claim', taskId: 'task-87' }],
  ])
    assert.equal((await request(path, body)).status, 403, path)
  assert.deepEqual(state.controls, [])
  await signIn(true)
  const plan = async (action) => (await request('plan', { action })).json()
  assert.equal((await (await request('snapshot')).json()).snapshot.plan.state, 'idle')
  assert.equal((await plan('run')).plan.state, 'running')
  assert.equal((await (await request('snapshot')).json()).snapshot.plan.state, 'running')
  assert.equal((await plan('pause')).plan.state, 'paused')
  assert.equal((await (await request('snapshot')).json()).snapshot.plan.state, 'paused')
  assert.equal((await plan('resume')).plan.state, 'running')
  state.queue = { running: true, state: 'paused_owner' }
  assert.equal((await (await request('snapshot')).json()).snapshot.plan.state, 'paused')
  state.queue = { running: true, state: 'checking' }
  assert.equal((await (await request('snapshot')).json()).snapshot.plan.state, 'running')
  state.queue = { running: true, state: 'running' }
  assert.equal((await plan('stop')).plan.state, 'stopping')
  assert.equal((await request('plan', { action: 'pause-run' })).status, 400)
  assert.equal((await request('plan', { action: 'run', taskId: 'task-87' })).status, 400)
  assert.equal((await request('agents/stop', {})).status, 200)
  assert.deepEqual(state.controls, [
    'queue/start {}',
    'queue/pause {"resume":false}',
    'queue/pause {"resume":true}',
    'queue/stop {}',
    'stop {}',
  ])
  state.controls.length = 0
  const task = async (action, taskId = 'task-87') => request('task', { action, taskId })
  assert.equal((await task('claim')).status, 200)
  assert.equal((await task('run')).status, 200)
  assert.equal((await task('stop')).status, 200)
  state.runs.push({ taskId: 'task-87' })
  assert.equal((await task('stop')).status, 200)
  assert.deepEqual(state.controls, [
    'tasks/action {"action":"start","taskId":"task-87"}',
    'tasks/dispatch {"taskId":"task-87"}',
    'stop {"taskId":"task-87"}',
    'tasks/abort {"taskId":"task-87"}',
  ])
  assert.equal((await task('pause')).status, 400)
  assert.equal((await task('claim', '../x')).status, 400)
  assert.equal((await request('task/pause', {})).status, 404)
  assert.equal((await request('runs/pause', {})).status, 404)
})

test('Core refusals reach the owner with their message', async (t) => {
  const { request, signIn, state } = await host(t)
  await signIn(true)
  state.refuse['queue/start'] = { status: 409, message: 'The queue runner is already running.' }
  const run = await request('plan', { action: 'run' })
  assert.equal(run.status, 409)
  assert.match((await run.json()).error, /already running/)
  state.refuse['tasks/action'] = { status: 409, message: 'Start refused while the queue runs.' }
  const claim = await request('task', { action: 'claim', taskId: 'task-87' })
  assert.equal(claim.status, 409)
  assert.match((await claim.json()).error, /queue runs/)
  state.refuse['tasks/dispatch'] = { status: 400, message: 'Task is done.' }
  const dispatch = await request('task', { action: 'run', taskId: 'task-87' })
  assert.equal(dispatch.status, 422)
  assert.match((await dispatch.json()).error, /Task is done/)
})

test('An unreadable Core error body is refused with its status', async (t) => {
  const { request, signIn, state } = await host(t)
  await signIn(true)
  state.unreadable.push('queue/start')
  const run = await request('plan', { action: 'run' })
  assert.equal(run.status, 502)
  assert.match((await run.json()).error, /unreadable error \(status 500\)/)
})

async function detailHost(t) {
  const key = 'a'.repeat(64)
  const calls = []
  const stored = {
    roles: {},
    queue: { concurrency: 2 },
    checks: { timeoutSeconds: 120, fullSuiteGateSeconds: 900, archiveSuiteMinutes: 30, project: [] },
    review: { timeoutSeconds: 120 },
    benchmarks: { minRate: 5, fewTasks: 10, targets: {} },
    activity: { retainDays: 14, retainMegabytes: 100 },
  }
  const missing = (res, code) =>
    res.writeHead(400).end(JSON.stringify({ ok: false, error: 'No such item', code }))
  const source = createServer(async (req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1')
    calls.push(req.method + ' ' + url.pathname + url.search)
    const human = req.headers.cookie === 'nativ_studio_key=' + key
    const route = url.pathname.replace('/api/pipeline/', '')
    const task = url.searchParams.get('taskId') ?? url.searchParams.get('id')
    res.setHeader('Content-Type', 'application/json')
    if (route === 'session') return res.end(JSON.stringify({ ok: true, human }))
    if (route === 'tasks')
      return res.end(
        JSON.stringify({ ok: true, projectName: 'nativ', overallStatus: 'in_progress', activeMilestoneId: null, milestones: [] }),
      )
    if (task === 'task-404') return missing(res, 'TASK_NOT_FOUND')
    const replies = {
      'tasks/runs': { ok: true, runs: [] },
      'tasks/logs': { ok: true, taskId: 'task-7', runId: null, status: 'done', totalBytes: 2, log: 'hi', truncated: false },
      'tasks/changes': { ok: true, taskId: 'task-7', scope: 'branch', base: null, files: [], bookkeepingHidden: 0 },
      'transcripts/lane': { ok: true, events: [] },
      'runs/transcript': { ok: true, runId: 'r1', taskId: 'task-7', events: 0, text: '' },
      worktrees: { ok: true, worktrees: [], baseBranch: null },
      'worktrees/diff': { ok: true, taskId: null, branch: 'feat/x', hasChanges: false, filesChanged: [], bookkeepingHidden: 0, diff: '' },
      'scorecard/task': { ok: true, task: { taskId: 'task-7', milestoneId: 'm1', doer: { role: null, model: null, lane: null }, attempts: [], firstTry: null, attemptsToPass: null, violations: {}, tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, fresh: 0 }, costUsd: null, shape: { issues: 0, byKind: {} }, lines: null, findings: {}, fixedBy: [] } },
      'studio/home': { ok: true, tiles: ['agents'], density: 'compact' },
      settings: { ok: true, settings: stored, defaults: {}, issues: [] },
    }
    if (route === 'settings' && req.method === 'PUT') {
      const chunks = []
      for await (const chunk of req) chunks.push(chunk)
      const patch = JSON.parse(Buffer.concat(chunks).toString()).settings
      for (const [section, fields] of Object.entries(patch)) Object.assign(stored[section], fields)
      return res.end(JSON.stringify({ ok: true, settings: stored }))
    }
    if (route === 'studio/home' && req.method === 'PUT') {
      const chunks = []
      for await (const chunk of req) chunks.push(chunk)
      const saved = JSON.parse(Buffer.concat(chunks).toString())
      return res.end(JSON.stringify({ ok: true, ...saved }))
    }
    if (replies[route]) return res.end(JSON.stringify(replies[route]))
    res.writeHead(404).end('{}')
  })
  await new Promise((resolve) => source.listen(0, '127.0.0.1', resolve))
  const core = new Core(source.address().port, 'nativ')
  const grant = await core.authorize('http://127.0.0.1:' + source.address().port + '/?key=' + key)
  const sessions = new Sessions()
  const server = studioHost({ core, sessions, dist: '.' })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  t.after(() => {
    for (const s of [server, source]) {
      s.close()
      s.closeAllConnections()
    }
  })
  const address = 'http://127.0.0.1:' + server.address().port
  let cookie = ''
  const request = (path, method = 'GET', payload) =>
    fetch(address + '/api/' + path, {
      method,
      headers: {
        origin: address,
        'Content-Type': 'application/json',
        'X-Studio': '1',
        'X-Studio-Client': client,
        cookie,
      },
      body: payload ? JSON.stringify(payload) : undefined,
    })
  async function signIn(owner) {
    const link = address + '/api/open?token=' + sessions.issueLink(owner ? grant : undefined)
    const response = await fetch(link, { redirect: 'manual' })
    cookie = response.headers.get('set-cookie').split(';')[0]
  }
  return { request, signIn, calls }
}

const detailRoutes = [
  ['runs?task=task-7', 'runs'],
  ['logs?task=task-7&tail=50', 'log'],
  ['changes?task=task-7&full=1', 'files'],
  ['transcript?run=r1', 'events'],
  ['lane-transcript?id=lane-1&after=2&kinds=say,tool', 'events'],
  ['worktrees', 'worktrees'],
  ['worktree-diff?task=task-7', 'diff'],
  ['scorecard?task=task-7', 'task'],
  ['home', 'tiles'],
]

test('an owner reads every detail route and a viewer is refused', async (t) => {
  const { request, signIn, calls } = await detailHost(t)
  await signIn(false)
  for (const [path] of detailRoutes) assert.equal((await request(path)).status, 403, path)
  assert.equal((await request('home', 'PUT', { tiles: [], density: 'compact' })).status, 403)
  assert.equal(calls.filter((call) => !/session|pipeline\/tasks$/.test(call)).length, 0)
  await signIn(true)
  for (const [path, field] of detailRoutes) {
    const response = await request(path)
    assert.equal(response.status, 200, path)
    assert.ok(field in (await response.json()), path)
  }
  assert.ok(calls.includes('GET /api/pipeline/tasks/logs?taskId=task-7&tailLines=50'))
  assert.ok(calls.includes('GET /api/pipeline/tasks/changes?taskId=task-7&full=true'))
  assert.ok(calls.includes('GET /api/pipeline/transcripts/lane?id=lane-1&after=2&kinds=say%2Ctool'))
})

test('an owner saves the home layout and bad layouts never reach Core', async (t) => {
  const { request, signIn, calls } = await detailHost(t)
  await signIn(true)
  const saved = await request('home', 'PUT', { tiles: ['agents', 'feed'], density: 'compact' })
  assert.equal(saved.status, 200)
  assert.deepEqual((await saved.json()).tiles, ['agents', 'feed'])
  const before = calls.length
  assert.equal((await request('home', 'PUT', { tiles: 'all', density: 'compact' })).status, 400)
  assert.equal((await request('home', 'PUT', { tiles: [], density: 'x', extra: 1 })).status, 400)
  assert.equal(calls.length, before)
})

test('an unknown task is 404 and bad queries are 400 before Core is called', async (t) => {
  const { request, signIn, calls } = await detailHost(t)
  await signIn(true)
  for (const path of ['logs?task=task-404', 'changes?task=task-404', 'scorecard?task=task-404'])
    assert.equal((await request(path)).status, 404, path)
  const before = calls.length
  for (const path of [
    'worktree-diff',
    'worktree-diff?task=task-7&branch=feat/x',
    'worktree-diff?branch=..%2Fx',
    'worktree-diff?branch=a%20b',
    'logs?task=task-7&tail=abc',
    'logs',
    'lane-transcript?id=lane-1&kinds=secret',
  ])
    assert.equal((await request(path)).status, 400, path)
  assert.equal(calls.length, before)
  assert.equal((await request('worktree-diff?branch=feat/x')).status, 200)
  assert.ok(calls.includes('GET /api/pipeline/worktrees/diff?branch=feat%2Fx'))
})

test('proof artifact kinds are kept, not turned into screenshots', async (t) => {
  const kinds = ['screenshot', 'recording', 'requests', 'console']
  const files = ['a.png', 'b.webm', 'c.json', 'd.json']
  const criteria = [
    {
      id: 'AC-01',
      text: 'x',
      outcome: 'pass',
      reason: null,
      stale: false,
      artifacts: kinds.map((kind, i) => ({ check: 'login', kind, file: files[i], bytes: 1 })),
    },
  ]
  const { request, signIn } = await proofHost(t, { criteria })
  await signIn(true)
  const proof = await (await request('proofs?task=task-7')).json()
  assert.deepEqual(proof.criteria[0].artifacts.map((a) => a.kind), kinds)
})

test('project settings are read by owner and viewer and saved by the owner only', async (t) => {
  const { request, signIn, calls } = await detailHost(t)
  await signIn(false)
  const viewer = await request('settings')
  assert.equal(viewer.status, 200)
  assert.equal((await viewer.json()).values['queue.concurrency'], 2)
  assert.equal((await request('settings', 'PUT', { values: { 'queue.concurrency': 3 } })).status, 403)
  assert.equal(calls.filter((call) => call.startsWith('PUT')).length, 0)
  await signIn(true)
  assert.equal((await (await request('settings')).json()).values['activity.retainDays'], 14)
  const saved = await request('settings', 'PUT', { values: { 'queue.concurrency': 4 } })
  assert.equal(saved.status, 200)
  assert.equal((await saved.json()).values['queue.concurrency'], 4)
  assert.ok(calls.includes('PUT /api/pipeline/settings'))
})

test('project settings outside the definition never reach Core', async (t) => {
  const { request, signIn, calls } = await detailHost(t)
  await signIn(true)
  const before = calls.length
  for (const values of [
    { 'queue.concurrency': 99 },
    { 'queue.concurrency': 1.5 },
    { 'queue.concurrency': '2' },
    { 'roles.pm.model': 1 },
    { 'checks.project': 1 },
    {},
  ])
    assert.equal((await request('settings', 'PUT', { values })).status, 400, JSON.stringify(values))
  assert.equal((await request('settings', 'PUT', { values: {}, extra: 1 })).status, 400)
  assert.equal(calls.length, before)
})

test('a sign-in link opens an owner session each time, and a bad token gets the earlier-start page', async (t) => {
  const f = await host(t)
  const token = f.sessions.issueLink('owner-grant')
  const open = (value) => fetch(f.address + '/api/open?token=' + value, { redirect: 'manual' })
  const response = await open(token)
  assert.equal(response.status, 303)
  assert.equal(response.headers.get('location'), '/?opened=1')
  const setCookie = response.headers.get('set-cookie')
  assert.match(setCookie, /^studio_session_\d+=[0-9a-f]{64}; .*HttpOnly; SameSite=Strict/)
  const again = await open(token)
  assert.equal(again.status, 303)
  assert.match(again.headers.get('set-cookie'), /^studio_session_\d+=[0-9a-f]{64};/)
  const bad = await open('0'.repeat(64))
  assert.equal(bad.status, 401)
  assert.equal(bad.headers.get('set-cookie'), null)
  assert.equal(bad.headers.get('content-type'), 'text/html; charset=utf-8')
  const page = await bad.text()
  assert.match(page, /This link is from an earlier start of Studio\./)
  assert.doesNotMatch(page, new RegExp(token + '|<script'))
})

test('a sign-in link sends a browser that is already signed in to Studio, with no new session', async (t) => {
  const f = await host(t)
  const token = f.sessions.issueLink('owner-grant')
  const open = (headers = {}) =>
    fetch(f.address + '/api/open?token=' + token, { redirect: 'manual', headers })
  const cookie = (await open()).headers.get('set-cookie').split(';')[0]
  const signedIn = await open({ cookie })
  assert.equal(signedIn.status, 303)
  assert.equal(signedIn.headers.get('location'), '/')
  assert.equal(signedIn.headers.get('set-cookie'), null)
  const signedOut = await open()
  assert.equal(signedOut.status, 303)
  assert.equal(signedOut.headers.get('location'), '/?opened=1')
})

test('a link without an owner cookie opens a viewer session', async (t) => {
  const f = await host(t)
  const session = f.sessions.acceptLink(f.sessions.issueLink())
  assert.equal(f.sessions.lookup(session).ownerCookie, undefined)
})

test('bad link tokens give 401 and the valid link keeps working', () => {
  const sessions = new Sessions()
  const token = sessions.issueLink()
  for (const bad of ['', 'abc', 'g'.repeat(64), '0'.repeat(64), token + '0'])
    assert.throws(() => sessions.acceptLink(bad), { status: 401, message: linkMessage })
  assert.ok(sessions.acceptLink(token))
  assert.ok(sessions.acceptLink(token))
})

test('the link route refuses a wrong host', async (t) => {
  const f = await host(t)
  const token = f.sessions.issueLink()
  const raw = (address, hostHeader, path) =>
    new Promise((resolve, reject) => {
      const url = new URL(address)
      httpRequest(
        { host: url.hostname, port: url.port, path, headers: { host: hostHeader } },
        (res) => {
          res.resume()
          res.on('end', () => resolve(res.statusCode))
        },
      )
        .on('error', reject)
        .end()
    })
  assert.equal(await raw(f.address, 'evil.example', '/api/open?token=' + token), 403)
  assert.ok(f.sessions.acceptLink(token))
})

test('hosts on different ports use different cookie names', async (t) => {
  const [a, b] = [await host(t), await host(t)]
  const name = async (f) => {
    const response = await fetch(f.address + '/api/open?token=' + f.sessions.issueLink(), {
      redirect: 'manual',
    })
    return response.headers.get('set-cookie').split('=')[0]
  }
  assert.notEqual(await name(a), await name(b))
})

function rawRequest(address, headers, path, method = 'GET') {
  return new Promise((resolve, reject) => {
    const url = new URL(address)
    const sent = Object.fromEntries(Object.entries(headers).filter(([, v]) => v !== undefined))
    httpRequest({ host: url.hostname, port: url.port, path, method, headers: sent }, (res) => {
      res.resume()
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers }))
    })
      .on('error', reject)
      .end()
  })
}

test('the host works through localhost, with Host and Origin matching each other', async (t) => {
  const f = await host(t)
  const port = new URL(f.address).port
  const local = 'localhost:' + port
  const opened = await rawRequest(
    f.address,
    { host: local },
    '/api/open?token=' + f.sessions.issueLink(),
  )
  assert.equal(opened.status, 303)
  const cookie = opened.headers['set-cookie'][0].split(';')[0]
  const studio = (path, origin, hostHeader, method = 'GET') =>
    rawRequest(
      f.address,
      { host: hostHeader, origin, 'x-studio': '1', 'x-studio-client': client, cookie },
      '/api/' + path,
      method,
    )
  assert.equal((await studio('snapshot', 'http://' + local, local)).status, 200)
  assert.equal((await studio('snapshot', undefined, local)).status, 200)
  assert.equal((await studio('forget', 'http://' + local, local, 'POST')).status, 404)
  const refused = [
    ['http://127.0.0.1:' + port, local],
    ['http://' + local, '127.0.0.1:' + port],
    ['http://localhost:1', 'localhost:1'],
    ['http://localhost', 'localhost'],
    ['http://localhost.evil.example:' + port, 'localhost.evil.example:' + port],
    ['https://' + local, local],
  ]
  for (const [origin, hostHeader] of refused)
    assert.equal((await studio('snapshot', origin, hostHeader)).status, 403, origin + hostHeader)
})

// A request that sends its own Host, Origin and cookie, for the addresses the tests need.
function send(address, headers, path, method = 'GET', payload) {
  const url = new URL(address)
  const sent = Object.fromEntries(
    Object.entries({ 'x-studio': '1', 'x-studio-client': client, ...headers }).filter(
      ([, value]) => value !== undefined,
    ),
  )
  if (payload) sent['content-type'] = 'application/json'
  return new Promise((resolve, reject) => {
    httpRequest({ host: url.hostname, port: url.port, path, method, headers: sent }, (res) => {
      let text = ''
      res.setEncoding('utf8')
      res.on('data', (chunk) => (text += chunk))
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, text }))
    })
      .on('error', reject)
      .end(payload ? JSON.stringify(payload) : undefined)
  })
}

const cookieOf = (response) => response.headers['set-cookie'][0].split(';')[0]

// The computer signs itself in through its own loopback address, as the owner.
async function openOnComputer(f) {
  const port = new URL(f.address).port
  const link = new URL(f.issueLink(true))
  const opened = await send(f.address, { host: '127.0.0.1:' + port }, link.pathname + link.search)
  assert.equal(opened.status, 303)
  return cookieOf(opened)
}

const computerAt = (f, cookie) => {
  const port = new URL(f.address).port
  return { host: '127.0.0.1:' + port, origin: 'http://127.0.0.1:' + port, cookie }
}

const phoneAt = (cookie) => ({ host: 'studio.example', origin: 'https://studio.example', cookie })

test('a loopback Host that came through a proxy is refused', async (t) => {
  const f = await fixture()
  t.after(f.close)
  const port = new URL(f.address).port
  const proxied = [
    'x-forwarded-for',
    'x-forwarded-host',
    'x-forwarded-proto',
    'forwarded',
    'tailscale-user-login',
  ]
  for (const header of proxied) {
    const response = await send(f.address, { host: '127.0.0.1:' + port, [header]: 'x' }, '/')
    assert.equal(response.status, 403, header)
  }
})

test('the removed code and device routes answer 404, signed in or not', async (t) => {
  const f = await fixture()
  t.after(f.close)
  const computer = computerAt(f, await openOnComputer(f))
  const routes = [
    ['POST', '/api/pair', { code: '12345678' }],
    ['POST', '/api/devices/code', { access: 'viewer' }],
    ['GET', '/api/devices'],
    ['PUT', '/api/devices/address', { origin: null }],
  ]
  for (const [method, path, payload] of routes) {
    const signedIn = await send(f.address, computer, path, method, payload)
    assert.equal(signedIn.status, 404, path)
    const signedOut = await send(f.address, computerAt(f), path, method, payload)
    assert.equal(signedOut.status, 404, path)
  }
})

const providerList = (state) => ({
  ok: true,
  providers: [{
    id: 'codex-cli', family: 'codex', label: 'Codex', via: null, state, expiresAt: null,
    fetchedAt: new Date().toISOString(), models: [],
  }],
})

// Changes what Core answers or whether it can be reached; undefined passes the call through.
function interceptCore(t, core, answer) {
  const original = globalThis.fetch
  t.mock.method(globalThis, 'fetch', (url, init) => {
    const target = String(url)
    const replaced = target.startsWith(core.origin) ? answer(target) : undefined
    return replaced ?? original(url, init)
  })
}

test('an unreachable Core answers core-unavailable, never core-incompatible', async (t) => {
  const { core, request, signIn } = await host(t)
  await signIn(false)
  assert.equal((await request('snapshot')).status, 200)
  interceptCore(t, core, () => Promise.reject(new TypeError('fetch failed')))
  const response = await request('snapshot')
  assert.equal(response.status, 503)
  assert.equal((await response.json()).code, 'core-unavailable')
})

test('a Core that answers a read with a 5xx is named core-unavailable, other refusals are not', async (t) => {
  const { core, request, signIn } = await host(t)
  await signIn(false)
  interceptCore(t, core, (url) =>
    url.includes('/tasks') ? Promise.resolve(new Response('{}', { status: 500 })) : undefined,
  )
  const down = await request('snapshot')
  assert.equal(down.status, 503)
  assert.equal((await down.json()).code, 'core-unavailable')
})

test('a Core with another API major is refused after the check interval and when a read fails', async (t) => {
  const [major] = STUDIO_API_VERSION.split('.').map(Number)
  const { state, request, signIn } = await host(t)
  await signIn(false)
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() })
  state.version = major + 1 + '.0.0'
  assert.equal((await request('snapshot')).status, 200)
  t.mock.timers.tick(31000)
  const refused = await request('snapshot')
  assert.equal(refused.status, 503)
  assert.equal((await refused.json()).code, 'core-incompatible')
  state.version = STUDIO_API_VERSION
  t.mock.timers.tick(31000)
  assert.equal((await request('snapshot')).status, 200)
  state.version = major + 1 + '.0.0'
  state.broken = 'tasks'
  const failed = await request('snapshot')
  assert.equal(failed.status, 503)
  assert.equal((await failed.json()).code, 'core-incompatible')
})

test('a failed read with an unreadable or missing version never proves incompatibility', async (t) => {
  const { core, state, request, signIn } = await host(t)
  await signIn(false)
  state.broken = 'tasks'
  state.omitVersion = true
  const missing = await request('snapshot')
  assert.equal(missing.status, 502)
  assert.equal((await missing.json()).code, undefined)
  state.omitVersion = false
  interceptCore(t, core, (url) =>
    url.endsWith('/version') ? Promise.resolve(Response.json({ ok: true })) : undefined,
  )
  assert.equal((await request('snapshot')).status, 502)
})

test('an older browser gets 426 with browser-outdated and stays paired', async (t) => {
  const { request, signIn } = await host(t)
  assert.equal((await request('snapshot', undefined, { 'X-Studio-Client': '0' })).status, 401)
  await signIn(false)
  for (const value of ['', '0', String(STUDIO_CLIENT - 1), 'x']) {
    const response = await request('snapshot', undefined, { 'X-Studio-Client': value })
    assert.equal(response.status, 426, value)
    assert.equal((await response.json()).code, 'browser-outdated')
  }
  assert.equal((await request('snapshot')).status, 200)
  assert.equal((await request('snapshot', undefined, { 'X-Studio-Client': '99' })).status, 200)
})

test('the session says whether providers worked, found none or failed, for owners only', async (t) => {
  const { request, signIn } = await host(t)
  await signIn(true)
  assert.equal((await (await request('snapshot')).json()).providers, 'ok')
  const failing = await host(t)
  await failing.signIn(true)
  failing.state.failing.add('providers')
  const failed = await (await failing.request('snapshot')).json()
  assert.equal(failed.providers, 'failed')
  assert.equal(failed.canEdit, false)
  const empty = await host(t)
  await empty.signIn(true)
  interceptCore(t, empty.core, (url) =>
    url.endsWith('/providers')
      ? Promise.resolve(Response.json(providerList('disconnected')))
      : undefined,
  )
  const none = await (await empty.request('snapshot')).json()
  assert.equal(none.providers, 'none')
  assert.deepEqual(none.snapshot.models, [])
  const viewer = await host(t)
  await viewer.signIn(false)
  const reply = await (await viewer.request('snapshot')).json()
  assert.equal('providers' in reply, false)
})

test('the unified queue counts each request once and marks the ones with no current explanation', async (t) => {
  const f = await host(t)
  f.state.escalations[0].classification = 'REQUIRE_HUMAN_DECISION'
  f.state.explanations['esc-1'] = 'none'
  f.state.changes.push({
    id: 'chg-1', status: 'proposed', taskId: 'task-89', change: { release: true }, reason: 'Try again.',
    createdAt: new Date().toISOString(), seen: 'stamp-2', check: { ok: true, reason: null },
    effects: { rewired: [] },
  })
  await f.signIn(true)
  const { snapshot } = await (await f.request('snapshot')).json()
  assert.equal(snapshot.requests.length, 1)
  const [card] = snapshot.requests
  assert.equal(card.id, 'review/esc-1')
  assert.equal(card.approvable, false)
  assert.equal(card.explanationState, 'none')
  assert.equal(card.explanation, null)
  assert.equal(card.allowed, 'computer')
})

test('a request with a current explanation is approvable and carries it', async (t) => {
  const f = await host(t)
  f.state.escalations[0].classification = 'REQUIRE_HUMAN_DECISION'
  await f.signIn(true)
  const { snapshot } = await (await f.request('snapshot')).json()
  const [card] = snapshot.requests
  assert.equal(card.approvable, true)
  assert.equal(card.explanationState, 'current')
  assert.equal(card.explanation.yesLabel, 'Continue')
})

test('a screen to judge and a style rule each join the list once, with their answers', async (t) => {
  const f = await host(t)
  f.state.reviewTasks.push('task-87')
  f.state.explanations['task-87/AC-01'] = 'none'
  f.state.styleDecisions.push({
    rule: 'no-raw-sql', title: 'No raw SQL', count: 2, files: ['core.ts'], command: 'nativ style scan',
    secret: 'contract text',
  })
  f.state.escalations[0].classification = 'REQUIRE_HUMAN_DECISION'
  await f.signIn(true)
  const { snapshot } = await (await f.request('snapshot')).json()
  const byId = Object.fromEntries(snapshot.requests.map((r) => [r.id, r]))
  assert.deepEqual(Object.keys(byId).sort(), ['review/esc-1', 'screen/task-87/AC-01', 'style/no-raw-sql'])
  assert.deepEqual(byId['screen/task-87/AC-01'].screen, {
    criterion: 'AC-01',
    attempt: '2026-12-21T10_00_00.000Z',
    picture: false,
  })
  assert.equal(byId['screen/task-87/AC-01'].approvable, false)
  assert.equal(byId['screen/task-87/AC-01'].explanationState, 'none')
  assert.deepEqual(byId['style/no-raw-sql'].style, {
    rule: 'no-raw-sql',
    count: 2,
    answers: ['nativ', 'codebase'],
  })
  assert.equal(byId['style/no-raw-sql'].explanationState, 'current')
  assert.equal(byId['style/no-raw-sql'].approvable, true)
  assert.doesNotMatch(JSON.stringify(snapshot.requests), /contract text|secret/)
})

test('a proof that cannot be read shows its own card and hides no other decision', async (t) => {
  const f = await host(t)
  f.state.reviewTasks.push('task-87')
  f.state.failing.add('proofs')
  f.state.escalations[0].classification = 'REQUIRE_HUMAN_DECISION'
  await f.signIn(true)
  const { snapshot } = await (await f.request('snapshot')).json()
  const byId = Object.fromEntries(snapshot.requests.map((r) => [r.id, r]))
  assert.deepEqual(Object.keys(byId).sort(), ['review/esc-1', 'screen/task-87/unread'])
  assert.deepEqual(byId['screen/task-87/unread'].screen, { criterion: null, attempt: null, picture: false })
})

test('an explanation request reaches Core only for the owner and the current version', async (t) => {
  const f = await host(t)
  f.state.escalations[0].classification = 'REQUIRE_HUMAN_DECISION'
  f.state.explanations['esc-1'] = 'stale'
  await f.signIn(true)
  const { snapshot } = await (await f.request('snapshot')).json()
  const [card] = snapshot.requests
  const stale = await f.request('explanations/request', { id: card.id, version: 'old-version' })
  assert.equal(stale.status, 409)
  const asked = await f.request('explanations/request', { id: card.id, version: card.version })
  assert.equal(asked.status, 200)
  assert.deepEqual(await asked.json(), { ok: true, status: 'queued', id: card.id })
  assert.deepEqual(f.state.explanationAsks, ['escalation esc-1'])
  await f.signIn(false)
  const viewer = await f.request('explanations/request', { id: card.id, version: card.version })
  assert.equal(viewer.status, 403)
  assert.equal(f.state.explanationAsks.length, 1)
})

test('the business report is read for the owner, with a checked period and zone', async (t) => {
  const f = await host(t)
  await f.signIn(true)
  const reply = await f.request('report?period=this-week&timeZone=Asia%2FManila')
  assert.equal(reply.status, 200)
  assert.equal((await reply.json()).report.title, 'This week')
  assert.deepEqual(f.state.reportQueries, ['?period=this-week&timeZone=Asia%2FManila'])
  assert.equal((await f.request('report?period=yesterday')).status, 400)
  assert.equal((await f.request('report?period=this-week&timeZone=..%2Fx')).status, 400)
  await f.signIn(false)
  assert.equal((await f.request('report?period=this-week')).status, 403)
})

test('a task and the active milestone show the date and problem the team gave, or null', async (t) => {
  const f = await host(t)
  await f.signIn(true)
  const before = (await (await f.request('snapshot')).json()).snapshot
  const blockedBefore = before.tasks.find((x) => x.id === 'task-89')
  assert.equal(blockedBefore.outcomeExpectedAt, null)
  assert.equal(blockedBefore.outcomeProblem, null)
  assert.equal(before.milestones.find((m) => m.id === 'm2').outcomeExpectedAt, null)
  f.state.outcomes['task-89'] = { expectedAt: '2027-01-15', problem: 'The storage owner has not replied.' }
  f.state.outcomes['task-90'] = { expectedAt: '2027-02-30', problem: 'token=abc123 is in the log' }
  f.state.milestoneOutcome = { expectedAt: '2027-03-31' }
  const { snapshot } = await (await f.request('snapshot')).json()
  const byId = Object.fromEntries(snapshot.tasks.map((x) => [x.id, x]))
  assert.equal(byId['task-89'].outcomeExpectedAt, '2027-01-15')
  assert.equal(byId['task-89'].outcomeProblem, 'The storage owner has not replied.')
  assert.equal(byId['task-90'].outcomeExpectedAt, null)
  assert.equal(byId['task-90'].outcomeProblem, null)
  assert.equal(byId['task-87'].outcomeExpectedAt, null)
  assert.equal(snapshot.milestones.find((m) => m.id === 'm2').outcomeExpectedAt, '2027-03-31')
})
