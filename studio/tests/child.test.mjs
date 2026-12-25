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
      open: true,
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

test('an incompatible Core gives one failed message and exit code 1', async (t) => {
  const f = await fixture({ omitVersion: true })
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

test('a start that names a private origin or saved address is refused as unreadable', async (t) => {
  const f = await fixture()
  t.after(f.close)
  const run = spawn(t)
  run.child.send(startMessage(f, { origin: 'https://studio.example.internal' }).message)
  const failed = await run.failed()
  assert.equal(failed.message, 'The Studio host got an unreadable message.')
  assert.equal(await run.exit, 1)
  assert.equal(run.messages.filter((m) => m.type === 'ready').length, 0)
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
  assert.doesNotMatch(run.output, /type open|Commands:|studio>/)
})

async function waitForOpens(run, count) {
  for (let i = 0; i < 100; i++) {
    const opens = run.messages.filter((m) => m.type === 'open')
    if (opens.length >= count) return opens
    await new Promise((resolve) => setTimeout(resolve, 20))
  }
  assert.fail('no open message ' + count)
}

test('Enter in the terminal sends a new sign-in link that works once', async (t) => {
  const f = await fixture()
  t.after(f.close)
  const run = spawn(t)
  run.child.send(startMessage(f, { interactive: true }).message)
  await run.ready()
  run.child.stdin.write('\n')
  const [opened] = await waitForOpens(run, 1)
  assert.match(opened.url, /^http:\/\/127\.0\.0\.1:\d+\/api\/open\?token=[0-9a-f]{64}$/)
  assert.equal(await signIn(opened.url), true)
  const reused = await fetch(opened.url, { redirect: 'manual' })
  assert.equal(reused.status, 401)
  run.child.send({ type: 'stop' })
  assert.equal(await run.exit, 0)
})

test('two quick Enters send two links and the last one works', async (t) => {
  const f = await fixture()
  t.after(f.close)
  const run = spawn(t)
  run.child.send(startMessage(f, { interactive: true }).message)
  await run.ready()
  run.child.stdin.write('\n\n')
  const [first, second] = await waitForOpens(run, 2)
  assert.notEqual(first.url, second.url)
  const stale = await fetch(first.url, { redirect: 'manual' })
  assert.equal(stale.status, 401)
  assert.equal(await signIn(second.url), true)
  run.child.send({ type: 'stop' })
  assert.equal(await run.exit, 0)
})

test('typed text without Enter sends nothing, and Ctrl+C stops the host', async (t) => {
  const f = await fixture()
  t.after(f.close)
  const run = spawn(t)
  run.child.send(startMessage(f, { interactive: true }).message)
  await run.ready()
  run.child.stdin.write('open')
  await new Promise((resolve) => setTimeout(resolve, 200))
  assert.equal(run.messages.filter((m) => m.type === 'open').length, 0)
  run.child.stdin.write(Buffer.from([0x03]))
  assert.equal(await run.exit, 0)
})
