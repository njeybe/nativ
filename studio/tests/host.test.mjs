import { test } from 'node:test'
import { runInNewContext } from 'node:vm'
import { readFile } from 'node:fs/promises'
import { createServer, request as httpRequest } from 'node:http'
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
import { fixture, finishedActivity } from './fixture.ts'
import { Core, checkCoreVersion, readProjectName } from '../host/core.ts'
import { studioHost } from '../host/server.ts'
import { printCommands, promptAnswer } from '../host/run.ts'
import { STUDIO_API_VERSION, tasksResponse } from '../../src/modules/studio-api/index.ts'
import { Pairing } from '../host/pairing.ts'
import { ownerRequests, projectData } from '../host/project.ts'
import { notify, subscribe } from '../host/alerts.ts'
import { changes } from '../src/live/summary.ts'
import { STUDIO_CLIENT } from '../src/live/contract.ts'

const client = String(STUDIO_CLIENT)
const fingerprint = (stamp) => createHash('sha256').update(stamp).digest('hex')

async function host(t, options) {
  const f = await fixture(undefined, options)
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
  async function pair(owner) {
    const response = await request('pair', { code: f.issue(owner) })
    const setCookie = response.headers.get('set-cookie')
    assert.match(setCookie, /HttpOnly; SameSite=Strict/)
    cookie = setCookie.split(';')[0]
  }
  return { ...f, request, pair }
}

test('pairing codes are short-lived, single use, attempt-limited and revocable', (t) => {
  t.mock.timers.enable({ apis: ['Date'] })
  const pairing = new Pairing()
  const code = pairing.issue()
  t.mock.timers.tick(121000)
  assert.throws(() => pairing.accept(code))
  const other = pairing.issue()
  for (let i = 0; i < 5; i++) assert.throws(() => pairing.accept('invalid'))
  assert.throws(() => pairing.accept(other))
  const active = pairing.issue()
  const session = pairing.accept(active)
  assert.throws(() => pairing.accept(active))
  assert.equal(pairing.active().length, 1)
  pairing.revoke(pairing.lookup(session).id)
  assert.equal(pairing.lookup(session), undefined)
  const expiring = pairing.accept(pairing.issue())
  t.mock.timers.tick(12 * 60 * 60 * 1000)
  assert.equal(pairing.lookup(expiring), undefined)
})

test('the host restricts origins, endpoints and credentials, including after revocation', async (t) => {
  const { pairing, request, pair } = await host(t)
  assert.equal((await request('snapshot')).status, 401)
  assert.equal(
    (await request('pair', { code: '00000000' }, { origin: 'https://wrong.example' })).status,
    403,
  )
  await pair(false)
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
  pairing.revoke(payload.device)
  assert.equal((await request('snapshot')).status, 401)
})

test('stopped runs and criterion decisions stay history and never count as active', async (t) => {
  const { state, request, pair } = await host(t)
  await pair(false)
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
  const { state, request, pair } = await host(t)
  await pair(false)
  const activity = finishedActivity()
  activity.lanes = activity.lanes.map((l) => ({ ...l, kind: 'subagent', role: null }))
  Object.assign(state, activity)
  const { snapshot } = await (await request('snapshot')).json()
  assert.equal(snapshot.past.length, 3)
  for (const run of snapshot.past) assert.equal(run.role, null)
})

test('only an authenticated owner can make narrow, fresh, supported model changes', async (t) => {
  const { state, request, pair } = await host(t)
  await pair(true)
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

test('only open human requests trigger opt-in notifications, once per device', async (t) => {
  const { state, pairing, pair, core } = await host(t)
  await pair(true)
  const [owner] = pairing.active()
  const push = {
    endpoint: 'https://web.push.apple.com/test',
    keys: { auth: 'a'.repeat(22), p256dh: 'a'.repeat(87) },
  }
  assert.throws(() => subscribe(owner, { ...push, endpoint: 'http://127.0.0.1/' }, []))
  assert.throws(() => subscribe(owner, { ...push, endpoint: 'https://other.example/' }, []))
  const before = await core.snapshot()
  assert.equal(before.requests.length, 0)
  subscribe(owner, push, before.requests)
  state.escalations[0].classification = 'REQUIRE_HUMAN_DECISION'
  const after = await core.snapshot()
  assert.equal(after.requests.length, 1)
  const sent = []
  const send = async (sub) => sent.push(sub)
  await notify(owner, after.requests, send)
  await notify(owner, after.requests, send)
  assert.deepEqual(sent, [push])
  assert.match(changes(before, after), /1 new request/)
  const answered = { ...state.escalations[0], humanDecision: { optionId: 'ok' } }
  const none = { plan: tasksResponse.parse({ ok: true, projectName: 'x', overallStatus: 'in_progress', activeMilestoneId: 'm1', milestones: [] }), changes: { ok: true, changes: [], human: true }, learnings: { ok: true, learnings: [] } }
  assert.deepEqual(ownerRequests({ ok: true, cards: [] }, { ok: true, escalations: [answered] }, none), [])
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

test('the lock screen remains generic and a tap routes to new or existing Studio windows', async () => {
  const handlers = {}
  const windows = []
  const actions = []
  const self = {
    location: { origin: 'https://private.example' },
    addEventListener: (name, handler) => {
      handlers[name] = handler
    },
    registration: { showNotification: async (title, options) => actions.push([title, options.body]) },
    clients: { matchAll: async () => windows, openWindow: async (path) => actions.push(path) },
  }
  const code = await readFile(new URL('../public/notifications.js', import.meta.url), 'utf8')
  runInNewContext(code, { self, URL })
  async function fire(name) {
    let result
    handlers[name]({
      notification: { close: () => actions.push('close') },
      waitUntil: (promise) => {
        result = promise
      },
    })
    await result
  }
  await fire('push')
  await fire('notificationclick')
  windows.push({
    url: 'https://private.example/',
    focus: async () => actions.push('focus'),
    postMessage: (msg) => actions.push(msg.type),
  })
  await fire('notificationclick')
  assert.deepEqual(actions, [
    ['nativ Studio', 'A decision needs your attention.'],
    'close',
    '/?review=requests',
    'close',
    'focus',
    'review-requests',
  ])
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

test('the private proxy must present the configured HTTPS host and origin', async (t) => {
  const origin = 'https://studio.example.internal'
  const f = await fixture(origin)
  t.after(f.close)
  const code = f.issue()
  function pair(host, source) {
    return new Promise((resolve, reject) => {
      const req = httpRequest(
        f.address + '/api/pair',
        {
          method: 'POST',
          headers: {
            host,
            origin: source,
            'X-Studio': '1',
            'Content-Type': 'application/json',
          },
        },
        (res) => {
          res.resume()
          resolve(res)
        },
      )
      req.on('error', reject)
      req.end(JSON.stringify({ code }))
    })
  }
  assert.equal((await pair('127.0.0.1', origin)).statusCode, 403)
  assert.equal((await pair('studio.example.internal', 'https://wrong.example')).statusCode, 403)
  const allowed = await pair('studio.example.internal', origin)
  assert.equal(allowed.statusCode, 200)
  const [cookie] = allowed.headers['set-cookie']
  assert.match(
    cookie,
    /^__Host-studio=[a-f0-9]+; Path=\/; HttpOnly; SameSite=Strict; Max-Age=43200; Secure$/,
  )
  assert.equal(allowed.headers['access-control-allow-origin'], undefined)
})

test('an expired grant or revocation during owner authorization stops a write', async (t) => {
  const { state, core, pairing, pair, request } = await host(t)
  await pair(true)
  const expected = { role: 'worker', ...state.current }
  const next = { role: 'worker', provider: 'claude-cli', model: 'sonnet', effort: 'medium' }
  const human = core.human.bind(core)
  core.human = async (cookie) => {
    const authorized = await human(cookie)
    pairing.revoke('all')
    return authorized
  }
  assert.equal((await request('model', { expected, next })).status, 403)
  assert.equal(state.writes, 0)
})

test('the host proceeds with a compatible Core and refuses another major', async (t) => {
  const [major] = STUDIO_API_VERSION.split('.').map(Number)
  const ok = await fixture(undefined, { version: major + '.99.0' })
  t.after(ok.close)
  assert.equal(await checkCoreVersion(ok.core.origin), major + '.99.0')
  const other = await fixture(undefined, { version: major + 1 + '.0.0' })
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
  const f = await fixture(undefined, { omitVersion: true })
  t.after(f.close)
  await assert.rejects(
    checkCoreVersion(f.core.origin),
    (err) => err.message.includes('/api/pipeline/version') && /Update nativ/.test(err.message),
  )
})

test('an invalid Core response names the route instead of crashing the host', async (t) => {
  const { state, request, pair } = await host(t)
  await pair(false)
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
    const { state, request, pair } = await host(t)
    await pair(route === 'providers')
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
    const { state, core, request, pair } = await host(t)
    await pair(true)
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
  const { state, request, pair } = await host(t, { hang: ['providers'] })
  await pair(false)
  const response = await request('snapshot')
  assert.equal(response.status, 200)
  const { snapshot } = await response.json()
  assert.ok(snapshot.roles.length > 0)
  assert.ok(state.settingsQueries.length > 0)
  assert.ok(state.settingsQueries.every((query) => query === '?check=0'))
})

test('an owner snapshot answers while the providers route is still pending', async (t) => {
  const { request, pair } = await host(t, { hang: ['providers'] })
  await pair(true)
  const response = await request('snapshot')
  assert.equal(response.status, 200)
  const payload = await response.json()
  assert.equal('providers' in payload, false)
  assert.equal(payload.canEdit, false)
  assert.deepEqual(payload.snapshot.models, [])
  assert.ok(payload.snapshot.roles.length > 0)
})

test('a later provider refresh keeps the last known models until the new list arrives', async (t) => {
  const { core, request, pair } = await host(t)
  await pair(true)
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
      reply.providers[0].models.push({ id: 'gpt-6', label: 'GPT 6', efforts: ['low'], locked: false })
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
    if (route === 'proofs') return res.end(JSON.stringify(options.broken ? { ok: true } : proof))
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
  const pairing = new Pairing()
  const server = studioHost({ core, pairing, dist: '.' })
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
  async function pair(owner) {
    const response = await request('pair', { code: pairing.issue(owner ? grant : undefined) })
    cookie = response.headers.get('set-cookie').split(';')[0]
  }
  return { request, pair, calls, pairing }
}

const file = 'proof-file?task=task-7&attempt=2026-12-21T10_00_00.000Z&check=login&file=shot.png'

test('a paired owner reads a proof and its file; others are refused', async (t) => {
  const { request, pair, calls } = await proofHost(t)
  assert.equal((await request('proofs?task=task-7')).status, 401)
  await pair(false)
  assert.equal((await request('proofs?task=task-7')).status, 403)
  assert.equal((await request(file)).status, 403)
  assert.equal((await request('proofs/decide', {})).status, 403)
  await pair(true)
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
  const { request, pair, calls } = await proofHost(t)
  await pair(true)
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
  const { request, pair } = await proofHost(t, { broken: true })
  await pair(true)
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
  const { request, pair } = await proofHost(t, { criteria })
  await pair(true)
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
  const { request, pair } = await proofHost(t, { criteria })
  await pair(true)
  const proof = await (await request('proofs?task=task-7')).json()
  assert.deepEqual(
    proof.criteria.map((c) => c.review),
    [true, false, false],
  )
})

test('proof metadata is refused once owner authorization expires', async (t) => {
  const { request, pair, calls, pairing } = await proofHost(t)
  await pair(true)
  assert.equal((await request('proofs?task=task-7')).status, 200)
  const before = calls.filter((call) => call.includes('/proofs')).length
  pairing.active()[0].ownerCookie = 'nativ_studio_key=' + 'f'.repeat(64)
  const response = await request('proofs?task=task-7')
  assert.equal(response.status, 403)
  assert.match((await response.json()).error, /expired/)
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
  const { request, pair, state, reads } = await reviewHost(t)
  await pair(true)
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
  const { request, pair, state } = await reviewHost(t)
  await pair(true)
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
  const { request, pair, state } = await host(t)
  await pair(true)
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
  const { request, pair, state } = await host(t)
  await pair(true)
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
  const { request, pair, state } = await reviewHost(t)
  await pair(false)
  assert.equal((await request('decide', { id: 'lesson/learn-1', decision: 'approve', version: null })).status, 403)
  const bulk = [{ id: 'lesson/learn-1', version: fingerprint('seen-learn-1') }]
  assert.equal((await request('review/bulk', { items: bulk })).status, 403)
  await pair(true)
  const refuse = async (body, status, message) => {
    const response = await request('decide', body)
    assert.equal(response.status, status, JSON.stringify(body))
    if (message) assert.match((await response.json()).error, message)
  }
  await refuse({ id: 'review/esc-3', decision: 'approve', version: null }, 403, /Review on host/)
  await refuse({ id: 'plan/pc-4', decision: 'approve', version: null }, 403, /Review on host/)
  await refuse({ id: 'access/card-1', decision: 'approve', version: null }, 403, /Review on host/)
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
  const { request, pair, state } = await reviewHost(t)
  await pair(true)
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
  const { request, pair, state } = await host(t)
  await pair(false)
  for (const [path, body] of [
    ['plan', { action: 'run' }],
    ['agents/stop', {}],
    ['task', { action: 'claim', taskId: 'task-87' }],
  ])
    assert.equal((await request(path, body)).status, 403, path)
  assert.deepEqual(state.controls, [])
  await pair(true)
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
  const { request, pair, state } = await host(t)
  await pair(true)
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
  const { request, pair, state } = await host(t)
  await pair(true)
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
  const pairing = new Pairing()
  const server = studioHost({ core, pairing, dist: '.' })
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
  async function pair(owner) {
    const response = await fetch(address + '/api/pair', {
      method: 'POST',
      headers: { origin: address, 'Content-Type': 'application/json', 'X-Studio': '1' },
      body: JSON.stringify({ code: pairing.issue(owner ? grant : undefined) }),
    })
    cookie = response.headers.get('set-cookie').split(';')[0]
  }
  return { request, pair, calls }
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
  const { request, pair, calls } = await detailHost(t)
  await pair(false)
  for (const [path] of detailRoutes) assert.equal((await request(path)).status, 403, path)
  assert.equal((await request('home', 'PUT', { tiles: [], density: 'compact' })).status, 403)
  assert.equal(calls.filter((call) => !/session|pipeline\/tasks$/.test(call)).length, 0)
  await pair(true)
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
  const { request, pair, calls } = await detailHost(t)
  await pair(true)
  const saved = await request('home', 'PUT', { tiles: ['agents', 'feed'], density: 'compact' })
  assert.equal(saved.status, 200)
  assert.deepEqual((await saved.json()).tiles, ['agents', 'feed'])
  const before = calls.length
  assert.equal((await request('home', 'PUT', { tiles: 'all', density: 'compact' })).status, 400)
  assert.equal((await request('home', 'PUT', { tiles: [], density: 'x', extra: 1 })).status, 400)
  assert.equal(calls.length, before)
})

test('an unknown task is 404 and bad queries are 400 before Core is called', async (t) => {
  const { request, pair, calls } = await detailHost(t)
  await pair(true)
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
  const { request, pair } = await proofHost(t, { criteria })
  await pair(true)
  const proof = await (await request('proofs?task=task-7')).json()
  assert.deepEqual(proof.criteria[0].artifacts.map((a) => a.kind), kinds)
})

test('project settings are read by owner and viewer and saved by the owner only', async (t) => {
  const { request, pair, calls } = await detailHost(t)
  await pair(false)
  const viewer = await request('settings')
  assert.equal(viewer.status, 200)
  assert.equal((await viewer.json()).values['queue.concurrency'], 2)
  assert.equal((await request('settings', 'PUT', { values: { 'queue.concurrency': 3 } })).status, 403)
  assert.equal(calls.filter((call) => call.startsWith('PUT')).length, 0)
  await pair(true)
  assert.equal((await (await request('settings')).json()).values['activity.retainDays'], 14)
  const saved = await request('settings', 'PUT', { values: { 'queue.concurrency': 4 } })
  assert.equal(saved.status, 200)
  assert.equal((await saved.json()).values['queue.concurrency'], 4)
  assert.ok(calls.includes('PUT /api/pipeline/settings'))
})

test('project settings outside the definition never reach Core', async (t) => {
  const { request, pair, calls } = await detailHost(t)
  await pair(true)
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

const linkMessage =
  'This link has expired or was already used. Type open in the Studio terminal for a new one.'

test('a single-use sign-in link opens an owner session once', async (t) => {
  const f = await host(t)
  const token = f.pairing.issueLink('owner-grant')
  const open = (value) => fetch(f.address + '/api/open?token=' + value, { redirect: 'manual' })
  const response = await open(token)
  assert.equal(response.status, 303)
  assert.equal(response.headers.get('location'), '/?opened=1')
  const setCookie = response.headers.get('set-cookie')
  assert.match(setCookie, /^studio_session_\d+=[0-9a-f]{64}; .*HttpOnly; SameSite=Strict/)
  assert.equal(f.pairing.active()[0].ownerCookie, 'owner-grant')
  const reused = await open(token)
  assert.equal(reused.status, 401)
  assert.equal(reused.headers.get('set-cookie'), null)
  assert.equal(reused.headers.get('content-type'), 'text/html; charset=utf-8')
  const page = await reused.text()
  assert.match(page, /expired or was already used/)
  assert.doesNotMatch(page, new RegExp(token + '|<script'))
})

test('a link without an owner cookie opens a viewer session', async (t) => {
  const f = await host(t)
  const session = f.pairing.acceptLink(f.pairing.issueLink())
  assert.equal(f.pairing.lookup(session).ownerCookie, undefined)
})

test('bad, expired and replaced link tokens give 401 and keep the valid link', async (t) => {
  t.mock.timers.enable({ apis: ['Date'] })
  const pairing = new Pairing()
  const token = pairing.issueLink()
  for (const bad of ['', 'abc', 'g'.repeat(64), '0'.repeat(64), token + '0'])
    assert.throws(() => pairing.acceptLink(bad), { status: 401, message: linkMessage })
  const kept = pairing.issueLink()
  assert.throws(() => pairing.acceptLink(token), { status: 401 })
  assert.ok(pairing.acceptLink(kept))
  const stale = pairing.issueLink()
  t.mock.timers.tick(5 * 60 * 1000 + 1)
  assert.throws(() => pairing.acceptLink(stale), { status: 401, message: linkMessage })
  const cleared = pairing.issueLink()
  pairing.revoke('all')
  assert.throws(() => pairing.acceptLink(cleared), { status: 401 })
})

test('the link route refuses a wrong host and never answers on a private address', async (t) => {
  const f = await host(t)
  const token = f.pairing.issueLink()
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
  assert.ok(f.pairing.acceptLink(token))
  const external = await fixture('https://studio.example')
  t.after(external.close)
  const port = new URL(external.address).port
  const hidden = external.pairing.issueLink()
  assert.equal(await raw(external.address, 'studio.example', '/api/open?token=' + hidden), 404)
  assert.equal(await raw(external.address, 'localhost:' + port, '/api/open?token=' + hidden), 303)
})

test('hosts on different ports use different cookie names', async (t) => {
  const [a, b] = [await host(t), await host(t)]
  const name = async (f) => {
    const response = await fetch(f.address + '/api/open?token=' + f.pairing.issueLink(), {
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
    '/api/open?token=' + f.pairing.issueLink(),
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
  assert.equal((await studio('forget', 'http://' + local, local, 'POST')).status, 200)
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
async function signIn(f) {
  const port = new URL(f.address).port
  const token = f.issueLink(true)
  const opened = await send(f.address, { host: '127.0.0.1:' + port }, '/api/open?token=' + token)
  assert.equal(opened.status, 303)
  return cookieOf(opened)
}

const computerAt = (f, cookie) => {
  const port = new URL(f.address).port
  return { host: '127.0.0.1:' + port, origin: 'http://127.0.0.1:' + port, cookie }
}

const phoneAt = (cookie) => ({ host: 'studio.example', origin: 'https://studio.example', cookie })

test('a private address leaves the computer signed in on loopback as owner', async (t) => {
  const f = await fixture('https://studio.example')
  t.after(f.close)
  const cookie = await signIn(f)
  assert.match(cookie, /^studio_session_\d+=[0-9a-f]{64}$/)
  const snapshot = await send(f.address, computerAt(f, cookie), '/api/snapshot')
  assert.equal(snapshot.status, 200)
  const body = JSON.parse(snapshot.text)
  assert.equal(body.owner, true)
  assert.equal(body.local, true)
})

test('a loopback Host that came through a proxy is refused', async (t) => {
  const f = await fixture('https://studio.example')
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

test('a phone session is refused by every device route on both addresses', async (t) => {
  const f = await fixture('https://studio.example')
  t.after(f.close)
  const port = new URL(f.address).port
  const routes = [
    ['GET', '/api/devices'],
    ['POST', '/api/devices/code', { access: 'viewer' }],
    ['POST', '/api/devices/cancel', {}],
    ['POST', '/api/devices/remove', { id: 'abcdef1234' }],
    ['PUT', '/api/devices/address', { origin: null }],
  ]
  const addresses = {
    loopback: { host: '127.0.0.1:' + port, origin: 'http://127.0.0.1:' + port },
    private: { host: 'studio.example', origin: 'https://studio.example' },
  }
  for (const [name, { host, origin }] of Object.entries(addresses)) {
    const paired = await send(f.address, { host, origin }, '/api/pair', 'POST', {
      code: f.issue(true),
    })
    assert.equal(paired.status, 200, name)
    const cookie = cookieOf(paired)
    for (const [method, path, payload] of routes) {
      const response = await send(f.address, { host, origin, cookie }, path, method, payload)
      assert.equal(response.status, 403, name + ' ' + path)
      assert.equal(JSON.parse(response.text).code, 'local-only', name + ' ' + path)
    }
  }
})

test('a code issued for viewer is refused when the phone asks for owner', async (t) => {
  const f = await fixture()
  t.after(f.close)
  const computer = computerAt(f, await signIn(f))
  const issued = await send(f.address, computer, '/api/devices/code', 'POST', { access: 'viewer' })
  assert.equal(issued.status, 200)
  const { code, link } = JSON.parse(issued.text)
  assert.equal(link, null)
  const owner = { code, access: 'owner' }
  const refused = await send(f.address, computer, '/api/pair', 'POST', owner)
  assert.equal(refused.status, 401)
  const viewer = await send(f.address, computer, '/api/pair', 'POST', { code, access: 'viewer' })
  assert.equal(viewer.status, 200)
  const snapshot = await send(f.address, computerAt(f, cookieOf(viewer)), '/api/snapshot')
  assert.equal(JSON.parse(snapshot.text).owner, false)
})

test('a pending code can be cancelled and then no phone can use it', async (t) => {
  const f = await fixture('https://studio.example')
  t.after(f.close)
  const computer = computerAt(f, await signIn(f))
  const issued = await send(f.address, computer, '/api/devices/code', 'POST', { access: 'viewer' })
  const { code, link } = JSON.parse(issued.text)
  assert.equal(link, 'https://studio.example/#pair=' + code + '&access=viewer')
  const listed = JSON.parse((await send(f.address, computer, '/api/devices')).text)
  assert.deepEqual(listed.pending, { access: 'viewer', expires: JSON.parse(issued.text).expires })
  assert.equal(listed.pending.code, undefined)
  const cancelled = await send(f.address, computer, '/api/devices/cancel', 'POST', {})
  assert.equal(cancelled.status, 200)
  const late = await send(f.address, phoneAt(undefined), '/api/pair', 'POST', { code })
  assert.equal(late.status, 401)
})

test('the address route refuses a command address and bad origins, and devices show no token', async (t) => {
  const command = await fixture('https://studio.example')
  t.after(command.close)
  const onCommand = computerAt(command, await signIn(command))
  const refusedCommand = await send(command.address, onCommand, '/api/devices/address', 'PUT', {
    origin: 'https://other.example',
  })
  assert.equal(refusedCommand.status, 409)
  const f = await fixture()
  t.after(f.close)
  const computer = computerAt(f, await signIn(f))
  const bad = [
    'http://studio.example',
    'https://studio.example/x',
    'https://me@studio.example',
    'https://localhost',
    'https://127.0.0.1',
    'nonsense',
  ]
  for (const origin of bad) {
    const response = await send(f.address, computer, '/api/devices/address', 'PUT', { origin })
    assert.equal(response.status, 400, origin)
  }
  const listed = await send(f.address, computer, '/api/devices')
  assert.equal(listed.status, 200)
  assert.equal(JSON.parse(listed.text).address.active, false)
  assert.doesNotMatch(listed.text, new RegExp(computer.cookie.split('=')[1]))
  const issued = await send(f.address, computer, '/api/devices/code', 'POST', { access: 'owner' })
  assert.equal(issued.status, 200)
  const pending = JSON.parse((await send(f.address, computer, '/api/devices')).text)
  assert.equal(pending.pending.access, 'owner')
  assert.equal(pending.pending.code, undefined)
  const missing = await send(f.address, computer, '/api/devices/remove', 'POST', { id: 'nope' })
  assert.equal(missing.status, 404)
  const own = JSON.parse(listed.text).devices.find((device) => device.current).id
  const self = await send(f.address, computer, '/api/devices/remove', 'POST', { id: own })
  assert.equal(self.status, 400)
})

test('changing or clearing the private address ends phone sessions and keeps the computer', async (t) => {
  const f = await fixture()
  t.after(f.close)
  const computer = computerAt(f, await signIn(f))
  const set = await send(f.address, computer, '/api/devices/address', 'PUT', {
    origin: 'https://studio.example',
  })
  assert.equal(set.status, 200)
  const pairPhone = async (host) =>
    cookieOf(
      await send(f.address, { host, origin: 'https://' + host }, '/api/pair', 'POST', {
        code: f.issue(),
      }),
    )
  const phoneOn = (host, cookie) =>
    send(f.address, { host, origin: 'https://' + host, cookie }, '/api/snapshot')
  const phone = await pairPhone('studio.example')
  assert.equal((await phoneOn('studio.example', phone)).status, 200)
  const changed = await send(f.address, computer, '/api/devices/address', 'PUT', {
    origin: 'https://other.example',
  })
  assert.equal(changed.status, 200)
  assert.equal((await phoneOn('other.example', phone)).status, 401)
  await pairPhone('other.example')
  const cleared = await send(f.address, computer, '/api/devices/address', 'PUT', { origin: null })
  assert.equal(cleared.status, 200)
  const listed = JSON.parse((await send(f.address, computer, '/api/devices')).text)
  assert.deepEqual(
    listed.devices.map((device) => device.local),
    [true],
  )
  const snapshot = await send(f.address, computer, '/api/snapshot')
  assert.equal(snapshot.status, 200)
})

// Calls studioHost directly, since the fixture cannot start with a saved address that is off.
async function savedHost(t, { fail = false, ...options }) {
  const key = 'a'.repeat(64)
  const source = createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1')
    const human = req.headers.cookie === 'nativ_studio_key=' + key
    res.setHeader('Content-Type', 'application/json')
    if (url.pathname === '/api/pipeline/session') return res.end(JSON.stringify({ ok: true, human }))
    if (url.pathname === '/api/pipeline/tasks')
      return res.end(
        JSON.stringify({
          ok: true,
          projectName: 'nativ',
          overallStatus: 'in_progress',
          activeMilestoneId: null,
          milestones: [],
        }),
      )
    res.writeHead(404).end('{}')
  })
  await new Promise((resolve) => source.listen(0, '127.0.0.1', resolve))
  t.after(() => closeServer(source))
  const core = new Core(source.address().port, 'nativ')
  const grant = await core.authorize('http://127.0.0.1:' + source.address().port + '/?key=' + key)
  const pairing = new Pairing()
  const saves = []
  const onAddress = async (origin) => {
    saves.push(origin)
    if (fail) throw Error('disk full')
  }
  const server = studioHost({ core, pairing, dist: '.', onAddress, ...options })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  t.after(() => closeServer(server))
  const address = 'http://127.0.0.1:' + server.address().port
  const opened = await send(
    address,
    { host: '127.0.0.1:' + server.address().port },
    '/api/open?token=' + pairing.issueLink(grant),
  )
  assert.equal(opened.status, 303)
  return { address, pairing, saves, computer: computerAt({ address }, cookieOf(opened)) }
}

function closeServer(server) {
  server.close()
  server.closeAllConnections()
}

test('a failed address save answers 500 and leaves the address, phones and code as they were', async (t) => {
  const f = await savedHost(t, {
    origin: 'https://studio.example',
    source: 'saved',
    saved: { origin: 'https://studio.example', port: 1 },
    fail: true,
  })
  const phone = { host: 'studio.example', origin: 'https://studio.example' }
  const paired = await send(f.address, phone, '/api/pair', 'POST', { code: f.pairing.issue() })
  assert.equal(paired.status, 200)
  const issued = await send(f.address, f.computer, '/api/devices/code', 'POST', { access: 'viewer' })
  assert.equal(issued.status, 200)
  const before = JSON.parse((await send(f.address, f.computer, '/api/devices')).text)
  const failed = await send(f.address, f.computer, '/api/devices/address', 'PUT', {
    origin: 'https://other.example',
  })
  assert.equal(failed.status, 500)
  assert.match(JSON.parse(failed.text).error, /Nothing changed/)
  assert.deepEqual(f.saves, ['https://other.example'])
  const after = JSON.parse((await send(f.address, f.computer, '/api/devices')).text)
  assert.deepEqual(after.address, before.address)
  assert.equal(after.address.origin, 'https://studio.example')
  assert.equal(after.devices.filter((device) => !device.local).length, 1)
  assert.deepEqual(after.devices, before.devices)
  assert.ok(after.pending)
  assert.deepEqual(after.pending, before.pending)
})

test('an address that is off can be cleared, and turned on for the current port', async (t) => {
  const f = await savedHost(t, { saved: { origin: 'https://studio.example', port: 1 } })
  const port = Number(new URL(f.address).port)
  const off = JSON.parse((await send(f.address, f.computer, '/api/devices')).text).address
  assert.deepEqual(off, {
    origin: 'https://studio.example',
    source: 'saved',
    active: false,
    port,
    savedPort: 1,
  })
  const phone = { host: 'studio.example', origin: 'https://studio.example' }
  const refused = await send(f.address, phone, '/api/pair', 'POST', { code: f.pairing.issue() })
  assert.equal(refused.status, 403)
  const on = await send(f.address, f.computer, '/api/devices/address', 'PUT', {
    origin: 'https://studio.example',
  })
  assert.equal(on.status, 200)
  const active = JSON.parse((await send(f.address, f.computer, '/api/devices')).text).address
  assert.deepEqual(active, {
    origin: 'https://studio.example',
    source: 'saved',
    active: true,
    port,
    savedPort: port,
  })
  const cleared = await send(f.address, f.computer, '/api/devices/address', 'PUT', { origin: null })
  assert.equal(cleared.status, 200)
  const none = JSON.parse((await send(f.address, f.computer, '/api/devices')).text).address
  assert.deepEqual(none, { origin: null, source: null, active: false, port, savedPort: null })
  assert.deepEqual(f.saves, ['https://studio.example', null])
})

test('an active address saved on another port is saved again, then left alone', async (t) => {
  const f = await savedHost(t, {
    origin: 'https://studio.example',
    source: 'saved',
    saved: { origin: 'https://studio.example', port: 1 },
  })
  const same = { origin: 'https://studio.example' }
  assert.equal((await send(f.address, f.computer, '/api/devices/address', 'PUT', same)).status, 200)
  assert.deepEqual(f.saves, ['https://studio.example'])
  const listed = JSON.parse((await send(f.address, f.computer, '/api/devices')).text).address
  assert.equal(listed.savedPort, listed.port)
  assert.equal((await send(f.address, f.computer, '/api/devices/address', 'PUT', same)).status, 200)
  assert.deepEqual(f.saves, ['https://studio.example'])
})

test('the prompt explains where a code goes and never repeats the digits', () => {
  const answer = promptAnswer('12345678')
  assert.match(answer, /browser of the device you want to pair/)
  assert.match(answer, /type open instead/)
  assert.doesNotMatch(answer, /12345678/)
  assert.match(promptAnswer('nonsense'), /^Use pair, owner/)
  assert.match(promptAnswer('1234567'), /^Use pair, owner/)
})

test('the commands hint sends phones to Settings, Devices', () => {
  const lines = []
  const log = console.log
  console.log = (...args) => lines.push(args.join(' '))
  try {
    printCommands()
  } finally {
    console.log = log
  }
  assert.equal(lines.at(-1), 'Phones connect in Settings, Devices.')
})

test('the command list says open signs in on this computer', () => {
  const lines = []
  const log = console.log
  console.log = (...args) => lines.push(args.join(' '))
  try {
    printCommands()
  } finally {
    console.log = log
  }
  assert.ok(lines.some((line) => line.includes('open (sign in on this computer)')))
})

const providerList = (state) => ({
  ok: true,
  providers: [{ id: 'codex-cli', family: 'codex', label: 'Codex', state, models: [] }],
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
  const { core, request, pair } = await host(t)
  await pair(false)
  assert.equal((await request('snapshot')).status, 200)
  interceptCore(t, core, () => Promise.reject(new TypeError('fetch failed')))
  const response = await request('snapshot')
  assert.equal(response.status, 503)
  assert.equal((await response.json()).code, 'core-unavailable')
})

test('a Core that answers a read with a 5xx is named core-unavailable, other refusals are not', async (t) => {
  const { core, request, pair } = await host(t)
  await pair(false)
  interceptCore(t, core, (url) =>
    url.includes('/tasks') ? Promise.resolve(new Response('{}', { status: 500 })) : undefined,
  )
  const down = await request('snapshot')
  assert.equal(down.status, 503)
  assert.equal((await down.json()).code, 'core-unavailable')
})

test('a Core with another API major is refused after the check interval and when a read fails', async (t) => {
  const [major] = STUDIO_API_VERSION.split('.').map(Number)
  const { state, request, pair } = await host(t)
  await pair(false)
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
  const { core, state, request, pair } = await host(t)
  await pair(false)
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
  const { request, pair } = await host(t)
  assert.equal((await request('snapshot', undefined, { 'X-Studio-Client': '0' })).status, 401)
  await pair(false)
  for (const value of ['', '0', String(STUDIO_CLIENT - 1), 'x']) {
    const response = await request('snapshot', undefined, { 'X-Studio-Client': value })
    assert.equal(response.status, 426, value)
    assert.equal((await response.json()).code, 'browser-outdated')
  }
  assert.equal((await request('snapshot')).status, 200)
  assert.equal((await request('snapshot', undefined, { 'X-Studio-Client': '99' })).status, 200)
})

test('the session says whether providers worked, found none or failed, for owners only', async (t) => {
  const { request, pair } = await host(t)
  await pair(true)
  assert.equal((await (await request('snapshot')).json()).providers, 'ok')
  const failing = await host(t)
  await failing.pair(true)
  failing.state.failing.add('providers')
  const failed = await (await failing.request('snapshot')).json()
  assert.equal(failed.providers, 'failed')
  assert.equal(failed.canEdit, false)
  const empty = await host(t)
  await empty.pair(true)
  interceptCore(t, empty.core, (url) =>
    url.endsWith('/providers')
      ? Promise.resolve(Response.json(providerList('disconnected')))
      : undefined,
  )
  const none = await (await empty.request('snapshot')).json()
  assert.equal(none.providers, 'none')
  assert.deepEqual(none.snapshot.models, [])
  const viewer = await host(t)
  await viewer.pair(false)
  const reply = await (await viewer.request('snapshot')).json()
  assert.equal('providers' in reply, false)
})
