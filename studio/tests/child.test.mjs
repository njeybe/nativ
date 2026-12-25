import { test } from 'node:test'
import { execFile, fork } from 'node:child_process'
import { createServer } from 'node:net'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import assert from 'node:assert/strict'
import { fixture } from './fixture.ts'
import { STUDIO_CLIENT } from '../src/live/contract.ts'

const web = mkdtempSync(join(tmpdir(), 'studio-web-'))
writeFileSync(join(web, 'index.html'), '<title>child test</title>')
const entry = fileURLToPath(new URL('../host/child.ts', import.meta.url))

function spawn(t) {
  const child = fork(entry, [], { silent: true })
  const run = { child, output: '', messages: [] }
  child.stdout.on('data', (chunk) => (run.output += chunk))
  child.stderr.on('data', (chunk) => (run.output += chunk))
  run.exit = new Promise((resolve) => child.once('exit', (code) => resolve(code)))
  const next = (type) =>
    new Promise((resolve) => {
      const found = run.messages.find((m) => m.type === type)
      if (found) return resolve(found)
      child.on('message', function listener(m) {
        if (m.type !== type) return
        child.off('message', listener)
        resolve(m)
      })
    })
  child.on('message', (m) => run.messages.push(m))
  run.ready = () => next('ready')
  run.failed = () => next('failed')
  run.address = () => next('address')
  run.open = () => next('open')
  t.after(() => child.kill())
  return run
}

function startMessage(f, extra = {}) {
  const key = f.coreCookie.split('=')[1]
  const corePort = new URL(f.coreAddress).port
  return {
    key,
    message: {
      type: 'start',
      corePort: Number(corePort),
      launchLink: 'http://127.0.0.1:' + corePort + '/?key=' + key,
      port: 0,
      web,
      interactive: false,
      ...extra,
    },
  }
}

async function signIn(openUrl) {
  const response = await fetch(openUrl, { redirect: 'manual' })
  assert.equal(response.status, 303)
  const cookie = response.headers.get('set-cookie').split(';')[0]
  const origin = new URL(openUrl).origin
  const snapshot = await fetch(origin + '/api/snapshot', {
    headers: { origin, cookie, 'X-Studio': '1', 'X-Studio-Client': String(STUDIO_CLIENT) },
  })
  return (await snapshot.json()).canEdit
}

async function signedInCookie(openUrl) {
  const response = await fetch(openUrl, { redirect: 'manual' })
  assert.equal(response.status, 303)
  return response.headers.get('set-cookie').split(';')[0]
}

// A request from the computer on its loopback address, signed in with the cookie.
function computer(address, cookie, path, method = 'GET', body) {
  const origin = new URL(address).origin
  return fetch(origin + path, {
    method,
    headers: {
      origin,
      cookie,
      'X-Studio': '1',
      'X-Studio-Client': String(STUDIO_CLIENT),
      'content-type': 'application/json',
    },
    body: body && JSON.stringify(body),
  })
}

async function freePort() {
  const probe = createServer()
  await new Promise((resolve) => probe.listen(0, '127.0.0.1', resolve))
  const port = probe.address().port
  await new Promise((resolve) => probe.close(resolve))
  return port
}

async function portIsFree(port) {
  const probe = createServer()
  await new Promise((resolve, reject) => {
    probe.once('error', reject)
    probe.listen(port, '127.0.0.1', resolve)
  })
  await new Promise((resolve) => probe.close(resolve))
}

test('the child reports ready and its link opens an owner session without leaking the key', async (t) => {
  const f = await fixture()
  t.after(f.close)
  const run = spawn(t)
  const { key, message } = startMessage(f)
  run.child.send(message)
  const ready = await run.ready()
  assert.match(ready.openUrl, /\/api\/open\?token=[0-9a-f]{64}$/)
  assert.equal(await signIn(ready.openUrl), true)
  run.child.send({ type: 'stop' })
  assert.equal(await run.exit, 0)
  assert.doesNotMatch(run.output, new RegExp(key))
  assert.doesNotMatch(JSON.stringify(run.messages), new RegExp(key))
  assert.match(run.output, /Sign in:/)
})

test('a start without a launch link gives only a viewer session', async (t) => {
  const f = await fixture()
  t.after(f.close)
  const run = spawn(t)
  run.child.send(startMessage(f, { launchLink: null }).message)
  const ready = await run.ready()
  assert.equal(await signIn(ready.openUrl), false)
})

test('the child ends after stop and after the parent disconnects, and frees its port', async (t) => {
  const f = await fixture()
  t.after(f.close)
  for (const how of ['stop', 'disconnect']) {
    const run = spawn(t)
    run.child.send(startMessage(f).message)
    const ready = await run.ready()
    const port = Number(new URL(ready.url).port)
    if (how === 'stop') run.child.send({ type: 'stop' })
    else run.child.disconnect()
    assert.equal(await run.exit, 0)
    await portIsFree(port)
  }
})

test('a busy port moves to the next one', async (t) => {
  const f = await fixture()
  t.after(f.close)
  const blocker = createServer()
  await new Promise((resolve) => blocker.listen(0, '127.0.0.1', resolve))
  t.after(() => blocker.close())
  const busy = blocker.address().port
  const run = spawn(t)
  run.child.send(startMessage(f, { port: busy }).message)
  const ready = await run.ready()
  const port = Number(new URL(ready.url).port)
  assert.ok(port > busy && port <= busy + 9)
})

test('with a private origin, a busy port fails and names the port instead of moving', async (t) => {
  const f = await fixture()
  t.after(f.close)
  const blocker = createServer()
  await new Promise((resolve) => blocker.listen(0, '127.0.0.1', resolve))
  t.after(() => blocker.close())
  const busy = blocker.address().port
  const run = spawn(t)
  const origin = 'https://studio.example.internal'
  run.child.send(startMessage(f, { port: busy, origin }).message)
  const failed = await run.failed()
  assert.match(failed.message, new RegExp(`Port ${busy} is already in use`))
  assert.equal(await run.exit, 1)
  assert.equal(run.messages.filter((m) => m.type === 'ready').length, 0)
})

test('an incompatible Core gives one failed message and exit code 1', async (t) => {
  const f = await fixture(undefined, { omitVersion: true })
  t.after(f.close)
  const run = spawn(t)
  const { key, message } = startMessage(f)
  run.child.send(message)
  const failed = await run.failed()
  assert.equal(await run.exit, 1)
  assert.equal(run.messages.filter((m) => m.type === 'failed').length, 1)
  assert.equal(run.messages.filter((m) => m.type === 'ready').length, 0)
  assert.doesNotMatch(failed.message, new RegExp(key))
  assert.doesNotMatch(run.output, new RegExp(key))
})

test('a second start is ignored', async (t) => {
  const f = await fixture()
  t.after(f.close)
  const run = spawn(t)
  run.child.send(startMessage(f).message)
  await run.ready()
  run.child.send(startMessage(f).message)
  run.child.send({ type: 'stop' })
  assert.equal(await run.exit, 0)
  assert.equal(run.messages.filter((m) => m.type === 'ready').length, 1)
})

test('a child started without an IPC channel prints one line and exits 1', async () => {
  const result = await new Promise((resolve) =>
    execFile(process.execPath, [entry], (error, stdout) => resolve({ code: error?.code, stdout })),
  )
  assert.equal(result.code, 1)
  assert.equal(result.stdout.trim().split('\n').length, 1)
})

test('the child serves the web folder it was given', async (t) => {
  const f = await fixture()
  t.after(f.close)
  const run = spawn(t)
  run.child.send(startMessage(f).message)
  const ready = await run.ready()
  const page = await fetch(ready.url + '/')
  assert.match(await page.text(), /child test/)
})

test('a web folder without index.html gives a failed message and exit code 1', async (t) => {
  const f = await fixture()
  t.after(f.close)
  const run = spawn(t)
  run.child.send(startMessage(f, { web: tmpdir() + '/studio-no-such-folder' }).message)
  const failed = await run.failed()
  assert.equal(failed.message, 'The Studio files are missing.')
  assert.equal(await run.exit, 1)
})

test('with a private origin the sign-in link stays on loopback and signs in as owner', async (t) => {
  const f = await fixture()
  t.after(f.close)
  const run = spawn(t)
  const port = await freePort()
  const origin = 'https://studio.example.internal'
  run.child.send(startMessage(f, { port, origin }).message)
  const ready = await run.ready()
  assert.equal(ready.url, 'http://127.0.0.1:' + port)
  assert.match(ready.openUrl, /^http:\/\/127\.0\.0\.1:\d+\/api\/open\?token=[0-9a-f]{64}$/)
  assert.equal(await signIn(ready.openUrl), true)
  run.child.send({ type: 'stop' })
  assert.equal(await run.exit, 0)
})

test('a saved address on the port it was saved on is active', async (t) => {
  const f = await fixture()
  t.after(f.close)
  const run = spawn(t)
  const port = await freePort()
  const origin = 'https://studio.example.internal'
  run.child.send(startMessage(f, { port, savedAddress: { origin, port } }).message)
  const ready = await run.ready()
  const cookie = await signedInCookie(ready.openUrl)
  const overview = await (await computer(ready.url, cookie, '/api/devices')).json()
  assert.equal(overview.address.active, true)
  assert.equal(overview.address.origin, origin)
  run.child.send({ type: 'stop' })
  assert.equal(await run.exit, 0)
})

test('a saved address on another port stays off and the banner says why', async (t) => {
  const f = await fixture()
  t.after(f.close)
  const run = spawn(t)
  const port = await freePort()
  const savedAddress = { origin: 'https://studio.example.internal', port: port + 1 }
  run.child.send(startMessage(f, { port, savedAddress }).message)
  const ready = await run.ready()
  const cookie = await signedInCookie(ready.openUrl)
  const overview = await (await computer(ready.url, cookie, '/api/devices')).json()
  assert.equal(overview.address.active, false)
  assert.equal(overview.address.savedPort, port + 1)
  run.child.send({ type: 'stop' })
  assert.equal(await run.exit, 0)
  assert.match(
    run.output,
    new RegExp(
      `Phone access is off: your private address points to port ${port + 1}, ` +
        `and this Studio uses port ${port}\\.`,
    ),
  )
})

test('an address change the parent confirms takes effect', async (t) => {
  const f = await fixture()
  t.after(f.close)
  const run = spawn(t)
  run.child.send(startMessage(f).message)
  const ready = await run.ready()
  const cookie = await signedInCookie(ready.openUrl)
  const origin = 'https://studio.example.internal'
  const put = computer(ready.url, cookie, '/api/devices/address', 'PUT', { origin })
  const asked = await run.address()
  assert.equal(asked.origin, origin)
  assert.equal(asked.port, Number(new URL(ready.url).port))
  run.child.send({ type: 'address-saved', id: asked.id, ok: true })
  assert.equal((await put).status, 200)
  const overview = await (await computer(ready.url, cookie, '/api/devices')).json()
  assert.equal(overview.address.active, true)
  run.child.send({ type: 'stop' })
  assert.equal(await run.exit, 0)
})

test('an address change the parent refuses is reported as not saved', async (t) => {
  const f = await fixture()
  t.after(f.close)
  const run = spawn(t)
  run.child.send(startMessage(f).message)
  const ready = await run.ready()
  const cookie = await signedInCookie(ready.openUrl)
  const put = computer(ready.url, cookie, '/api/devices/address', 'PUT', {
    origin: 'https://studio.example.internal',
  })
  const asked = await run.address()
  run.child.send({ type: 'address-saved', id: asked.id, ok: false })
  assert.equal((await put).status, 500)
  const overview = await (await computer(ready.url, cookie, '/api/devices')).json()
  assert.equal(overview.address.active, false)
  run.child.send({ type: 'stop' })
  assert.equal(await run.exit, 0)
})

test('an address change the parent never answers is reported as not saved', async (t) => {
  const f = await fixture()
  t.after(f.close)
  const run = spawn(t)
  run.child.send(startMessage(f).message)
  const ready = await run.ready()
  const cookie = await signedInCookie(ready.openUrl)
  const put = await computer(ready.url, cookie, '/api/devices/address', 'PUT', {
    origin: 'https://studio.example.internal',
  })
  assert.equal(put.status, 500)
  const overview = await (await computer(ready.url, cookie, '/api/devices')).json()
  assert.equal(overview.address.active, false)
  run.child.send({ type: 'stop' })
  assert.equal(await run.exit, 0)
})

test('the banner shows one address, and it is the sign-in link', async (t) => {
  const f = await fixture()
  t.after(f.close)
  const run = spawn(t)
  run.child.send(startMessage(f).message)
  const ready = await run.ready()
  assert.equal(await signIn(ready.openUrl), true)
  run.child.send({ type: 'stop' })
  assert.equal(await run.exit, 0)
  const addresses = run.output.match(/http:\/\/127\.0\.0\.1:\d+/g)
  assert.deepEqual(addresses, [ready.openUrl.split('/api/')[0]])
  assert.match(run.output, /Sign in: http:\/\/127\.0\.0\.1:\d+\/api\/open\?token=[0-9a-f]{64}\n/)
  assert.match(run.output, /The link works once, for five minutes\. Type open for a new one\./)
})

test('open in the terminal sends a new sign-in link that works once', async (t) => {
  const f = await fixture()
  t.after(f.close)
  const run = spawn(t)
  run.child.send(startMessage(f, { interactive: true }).message)
  await run.ready()
  run.child.stdin.write('open\n')
  const opened = await run.open()
  assert.match(opened.url, /^http:\/\/127\.0\.0\.1:\d+\/api\/open\?token=[0-9a-f]{64}$/)
  assert.equal(await signIn(opened.url), true)
  const reused = await fetch(opened.url, { redirect: 'manual' })
  assert.equal(reused.status, 401)
  run.child.send({ type: 'stop' })
  assert.equal(await run.exit, 0)
})
