import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { fixture } from './fixture.ts'
import { STUDIO_CLIENT } from '../src/live/contract.ts'

const client = String(STUDIO_CLIENT)
const marker = 'sk-test-marker-7f3a'
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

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
    const text = await response.text()
    return { status: response.status, text, body: text ? JSON.parse(text) : null }
  }
  return { f, request }
}

// The code is only ever read from the terminal line the host printed.
const codeFromTerminal = (f) => f.state.terminal.at(-1).match(/: (\d{6}) \(valid/)[1]
const wrongCode = (code) => (code === '000000' ? '111111' : '000000')

async function requestCode(request, action = 'save', provider = 'claude-api') {
  return request('POST', 'providers/code', { action, provider })
}

async function saveKey(request, code, provider = 'claude-api', key = marker) {
  return request('POST', 'providers/key', { provider, key, code })
}

test('a key change without a terminal is refused and Core is not called', async (t) => {
  const { f, request } = await signedHost(t, { options: { noTerminal: true } })
  const reply = await requestCode(request)
  assert.equal(reply.status, 403)
  assert.equal((await saveKey(request, '123456')).status, 403)
  assert.deepEqual(f.state.keyWrites, [])
})

test('a code request prints one terminal line and the reply has no code', async (t) => {
  const { f, request } = await signedHost(t)
  const reply = await requestCode(request)
  assert.equal(reply.status, 200)
  assert.equal(f.state.terminal.length, 1)
  const code = codeFromTerminal(f)
  assert.equal(f.state.terminal[0], `Studio code to add a key for Claude API: ${code} (valid 2 minutes)`)
  assert.equal(reply.text.includes(code), false)
})

test('a right code saves the key once, and the same code does not work again', async (t) => {
  const { f, request } = await signedHost(t)
  await requestCode(request)
  const code = codeFromTerminal(f)
  const saved = await saveKey(request, code)
  assert.equal(saved.status, 200)
  assert.equal(saved.body.ok, true)
  assert.equal(saved.text.includes(marker), false)
  assert.deepEqual(f.state.keyWrites, ['providers/key'])
  const again = await saveKey(request, code)
  assert.equal(again.status, 422)
  assert.deepEqual(f.state.keyWrites, ['providers/key'])
})

test('a wrong code is refused before Core is called', async (t) => {
  const { f, request } = await signedHost(t)
  await requestCode(request)
  const reply = await saveKey(request, wrongCode(codeFromTerminal(f)))
  assert.equal(reply.status, 422)
  assert.equal(reply.text.includes(marker), false)
  assert.deepEqual(f.state.keyWrites, [])
})

test('a code works only for its own action and provider', async (t) => {
  const { f, request } = await signedHost(t)
  await requestCode(request, 'save', 'claude-api')
  const code = codeFromTerminal(f)
  const removed = await request('POST', 'providers/remove', { provider: 'claude-api', code })
  assert.equal(removed.status, 422)
  const otherProvider = await saveKey(request, code, 'openai-api')
  assert.equal(otherProvider.status, 422)
  assert.deepEqual(f.state.keyWrites, [])
})

test('three wrong tries end the code and wait 30 seconds before a new one', async (t) => {
  const { f, request } = await signedHost(t)
  await requestCode(request)
  const wrong = wrongCode(codeFromTerminal(f))
  const statuses = []
  for (let i = 0; i < 3; i++) statuses.push((await saveKey(request, wrong)).status)
  assert.deepEqual(statuses, [422, 422, 429])
  assert.equal((await requestCode(request)).status, 429)
  f.state.clock += 30_000
  assert.equal((await requestCode(request)).status, 200)
  assert.deepEqual(f.state.keyWrites, [])
})

// A new code, then a wrong guess; the clock moves on only between tries, never after the last.
async function wrongRound(f, request) {
  const statuses = []
  for (let i = 0; i < 3; i++) {
    statuses.push((await requestCode(request)).status)
    statuses.push((await saveKey(request, wrongCode(codeFromTerminal(f)))).status)
    if (i < 2) f.state.clock += 5_000
  }
  return statuses
}

const waitOf = (reply) => Number(reply.body.error.match(/Wait (\d+) seconds/)[1])

test('guess, request, guess, request gets at most three tries per waiting period', async (t) => {
  const { f, request } = await signedHost(t)
  assert.deepEqual(await wrongRound(f, request), [200, 422, 200, 422, 200, 429])
  const refused = await requestCode(request)
  assert.equal(refused.status, 429)
  assert.equal(waitOf(refused), 30)
  f.state.clock += 30_000
  assert.deepEqual(await wrongRound(f, request), [200, 422, 200, 422, 200, 429])
  assert.equal(waitOf(await requestCode(request)), 120)
  assert.deepEqual(f.state.keyWrites, [])
})

test('each further round of wrong tries waits longer: 30 s, 2 min, then 10 min', async (t) => {
  const { f, request } = await signedHost(t)
  const waits = []
  for (let round = 0; round < 3; round++) {
    await wrongRound(f, request)
    const refused = await requestCode(request)
    waits.push(waitOf(refused))
    f.state.clock += waits.at(-1) * 1000
  }
  assert.deepEqual(waits, [30, 120, 600])
  assert.deepEqual(f.state.keyWrites, [])
})

test('a guess during the wait is refused without a check', async (t) => {
  const { f, request } = await signedHost(t)
  await wrongRound(f, request)
  f.state.clock += 10_000
  const reply = await saveKey(request, '123456')
  assert.equal(reply.status, 429)
  assert.equal(waitOf(reply), 20)
  assert.deepEqual(f.state.keyWrites, [])
})

test('guesses with no open code count toward the wrong tries', async (t) => {
  const { request } = await signedHost(t)
  const statuses = []
  for (let i = 0; i < 3; i++) statuses.push((await saveKey(request, '123456')).status)
  assert.deepEqual(statuses, [422, 422, 429])
})

test('a correct code resets the wrong count', async (t) => {
  const { f, request } = await signedHost(t)
  await requestCode(request)
  await saveKey(request, wrongCode(codeFromTerminal(f)))
  await saveKey(request, wrongCode(codeFromTerminal(f)))
  assert.equal((await saveKey(request, codeFromTerminal(f))).status, 200)
  f.state.clock += 5_000
  await requestCode(request)
  const statuses = [
    (await saveKey(request, wrongCode(codeFromTerminal(f)))).status,
    (await saveKey(request, wrongCode(codeFromTerminal(f)))).status,
  ]
  assert.deepEqual(statuses, [422, 422])
  assert.deepEqual(f.state.keyWrites, ['providers/key'])
})

test('new codes come at most one every 5 seconds and ten every 10 minutes', async (t) => {
  const { f, request } = await signedHost(t)
  assert.equal((await requestCode(request)).status, 200)
  const early = await requestCode(request)
  assert.equal(early.status, 429)
  assert.equal(waitOf(early), 5)
  f.state.clock += 5_000
  for (let i = 0; i < 9; i++) {
    assert.equal((await requestCode(request)).status, 200)
    f.state.clock += 5_000
  }
  const limited = await requestCode(request)
  assert.equal(limited.status, 429)
  assert.equal(waitOf(limited), 550)
  f.state.clock += 550_000
  assert.equal((await requestCode(request)).status, 200)
})

test('three wrong tries print a warning line and never the wrong values', async (t) => {
  const { f, request } = await signedHost(t)
  await requestCode(request)
  const wrong = wrongCode(codeFromTerminal(f))
  for (let i = 0; i < 3; i++) await saveKey(request, wrong)
  assert.equal(
    f.state.terminal.at(-1),
    'Three wrong codes were entered in Studio. If this was not you, press Ctrl+C to stop Studio.',
  )
  assert.equal(f.state.terminal.some((line) => line.includes(wrong)), false)
})

test('a code expires two minutes after it was printed', async (t) => {
  const { f, request } = await signedHost(t)
  await requestCode(request)
  const code = codeFromTerminal(f)
  f.state.clock += 120_000
  assert.equal((await saveKey(request, code)).status, 422)
  assert.deepEqual(f.state.keyWrites, [])
})

test('a new request replaces the open code', async (t) => {
  const { f, request } = await signedHost(t)
  await requestCode(request)
  const first = codeFromTerminal(f)
  f.state.clock += 5_000
  await requestCode(request)
  const second = codeFromTerminal(f)
  if (first !== second) assert.equal((await saveKey(request, first)).status, 422)
  assert.equal((await saveKey(request, second)).status, 200)
})

test('a key call that times out answers unknown and is never retried', async (t) => {
  const { f, request } = await signedHost(t, {
    options: { limits: { key: 50 }, keyRoute: () => new Promise(() => {}) },
  })
  await requestCode(request)
  const reply = await saveKey(request, codeFromTerminal(f))
  assert.equal(reply.status, 200)
  assert.equal(reply.body.ok, false)
  assert.equal(reply.body.outcome, 'unknown')
  await sleep(20)
  assert.deepEqual(f.state.keyWrites, ['providers/key'])
})

test('Core key codes map to fixed texts that never echo the key', async (t) => {
  const cases = [
    ['KEY_REJECTED', 200, 422, 'The provider did not accept this key. The saved key is unchanged.'],
    ['KEY_FROM_ENVIRONMENT', 409, 409, 'An environment variable sets this key, so Studio cannot change it.'],
    ['CREDENTIAL_STORE_UNAVAILABLE', 503, 503, 'Core cannot reach the system credential store on this computer.'],
    [
      'KEY_RESTORE_FAILED',
      200,
      422,
      'The previous key may no longer work. Check the connection before starting more work.',
    ],
  ]
  for (const [code, coreStatus, status, text] of cases) {
    const keyRoute = async () => ({ status: coreStatus, body: { ok: false, code, error: marker } })
    const { f, request } = await signedHost(t, { options: { keyRoute } })
    await requestCode(request)
    const reply = await saveKey(request, codeFromTerminal(f))
    assert.equal(reply.status, status, code)
    assert.equal(reply.body.error, text, code)
    assert.equal(reply.text.includes(marker), false, code)
  }
})

test('invalid key requests are refused before Core is called', async (t) => {
  const { f, request } = await signedHost(t)
  await requestCode(request)
  const code = codeFromTerminal(f)
  const bodies = [
    { provider: 'claude-api', key: marker, code, extra: 1 },
    { provider: 'unknown-api', key: marker, code },
    { provider: 'claude-api', key: 'k'.repeat(513), code },
    { provider: 'claude-api', key: '', code },
  ]
  for (const body of bodies) {
    const reply = await request('POST', 'providers/key', body)
    assert.equal(reply.status, 400)
    assert.equal(reply.body.error, 'Invalid key request.')
  }
  assert.deepEqual(f.state.keyWrites, [])
})

test('a CLI sign-in starts without a code and reads back as done', async (t) => {
  const { request } = await signedHost(t)
  const started = await request('POST', 'providers/connect', { provider: 'codex-cli' })
  assert.equal(started.status, 200)
  let job = started.body.job
  for (let i = 0; i < 80 && job.state === 'running'; i++) {
    await sleep(25)
    job = (await request('GET', 'providers/connect?provider=codex-cli')).body.job
  }
  assert.deepEqual(job, { state: 'done', connected: true })
})

test('a sign-in for an API provider is refused', async (t) => {
  const { request } = await signedHost(t)
  const reply = await request('POST', 'providers/connect', { provider: 'claude-api' })
  assert.equal(reply.status, 400)
})

test('a browser that is not the owner cannot change keys', async (t) => {
  const { f, request } = await signedHost(t, { owner: false })
  assert.equal((await requestCode(request)).status, 403)
  assert.deepEqual(f.state.keyWrites, [])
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
      if (fault === 'text') return res.writeHead(200, { 'Content-Type': 'text/plain' }).end('Saved, maybe.')
      if (fault === 'redirect') return res.writeHead(302, { Location: '/elsewhere' }).end()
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

const keyWrites = [
  {
    name: 'save',
    action: 'save',
    route: 'providers/key',
    send: (request, code) => saveKey(request, code),
  },
  {
    name: 'removal',
    action: 'remove',
    route: 'providers/disconnect',
    send: (request, code) => request('POST', 'providers/remove', { provider: 'claude-api', code }),
  },
]

for (const write of keyWrites) {
  test(`a key ${write.name} with Core refusing the connection is a failure`, async (t) => {
    const { f, request } = await signedHost(t)
    await requestCode(request, write.action)
    await brokenCore(t, f, write.route, 'refused')
    const reply = await write.send(request, codeFromTerminal(f))
    assert.equal(reply.status, 503)
    assert.equal(reply.body.code, 'core-unavailable')
  })

  test(`a key ${write.name} that fails for no known network cause is unknown, with one line and no key`, async (t) => {
    const { f, request } = await signedHost(t)
    const lines = captureStderr(t)
    await requestCode(request, write.action)
    await brokenCore(t, f, write.route, 'redirect')
    const reply = await write.send(request, codeFromTerminal(f))
    assert.equal(reply.body.outcome, 'unknown')
    assert.deepEqual(faultLines(lines), [`Studio host: write to POST /api/pipeline/${write.route} failed: TypeError\n`])
    assert.equal(lines.join('').includes(marker), false)
  })

  for (const fault of ['reset', 'half', 'text']) {
    test(`a key ${write.name} whose answer breaks (${fault}) is unknown and never retried`, async (t) => {
      const { f, request } = await signedHost(t)
      await requestCode(request, write.action)
      const writes = await brokenCore(t, f, write.route, fault)
      const reply = await write.send(request, codeFromTerminal(f))
      assert.equal(reply.status, 200)
      assert.equal(reply.body.ok, false)
      assert.equal(reply.body.outcome, 'unknown')
      assert.equal(writes.length, 1)
      assert.equal(reply.text.includes(marker), false)
    })
  }
}

// Waits until a condition holds, so a test acts only once Core has the write.
async function until(check) {
  for (let i = 0; i < 200; i++) {
    if (check()) return
    await sleep(5)
  }
  assert.fail('the condition never held')
}

// Captures stderr lines; the host writes its own fault lines there.
function captureStderr(t) {
  const lines = []
  t.mock.method(process.stderr, 'write', (chunk) => {
    lines.push(String(chunk))
    return true
  })
  return lines
}

const faultLines = (lines) => lines.filter((line) => line.includes('write to'))

test('a key save Core applied, with the session ended during it, says the change was made', async (t) => {
  const keyRoute = async () => {
    await sleep(100)
    return { status: 200, body: { ok: true, source: 'system credential store', present: true } }
  }
  const { f, request } = await signedHost(t, { options: { keyRoute } })
  await requestCode(request)
  const pending = saveKey(request, codeFromTerminal(f))
  await until(() => f.state.keyWrites.length === 1)
  f.sessions.clear()
  const reply = await pending
  assert.equal(reply.status, 401)
  assert.equal(reply.body.code, 'applied-signed-out')
  assert.equal(reply.text.includes(marker), false)
  assert.deepEqual(f.state.keyWrites, ['providers/key'])
})

test('a key save Core refused, with the session ended during it, keeps the plain sign-in answer', async (t) => {
  const keyRoute = async () => {
    await sleep(100)
    return { status: 200, body: { ok: false, code: 'KEY_REJECTED', error: marker } }
  }
  const { f, request } = await signedHost(t, { options: { keyRoute } })
  await requestCode(request)
  const pending = saveKey(request, codeFromTerminal(f))
  await until(() => f.state.keyWrites.length === 1)
  f.sessions.clear()
  const reply = await pending
  assert.equal(reply.status, 401)
  assert.equal(reply.body.code, undefined)
  assert.equal(reply.text.includes(marker), false)
})

test('a key change that times out writes no stderr line', async (t) => {
  const lines = captureStderr(t)
  const { f, request } = await signedHost(t, {
    options: { limits: { key: 50 }, keyRoute: () => new Promise(() => {}) },
  })
  await requestCode(request)
  const reply = await saveKey(request, codeFromTerminal(f))
  assert.equal(reply.body.outcome, 'unknown')
  assert.deepEqual(faultLines(lines), [])
})
