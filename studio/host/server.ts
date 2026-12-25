import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { readFile } from 'node:fs/promises'
import { extname, join } from 'node:path'
import { z } from 'zod'
import {
  STUDIO_CLIENT,
  addressSchema,
  codeSchema,
  pairSchema,
  removeSchema,
} from '../src/live/contract.ts'
import { Core, HostError } from './core.ts'
import { Pairing, linkMessage, type Device } from './pairing.ts'
import { notify, subscribe, type pushService } from './alerts.ts'

// Detail reads are fetched on demand for the owner and never join the offline snapshot.
const READS = {
  'GET /api/runs': (core: Core) => core.runs.bind(core),
  'GET /api/logs': (core: Core) => core.logs.bind(core),
  'GET /api/transcript': (core: Core) => core.runTranscript.bind(core),
  'GET /api/lane-transcript': (core: Core) => core.laneTranscript.bind(core),
  'GET /api/changes': (core: Core) => core.changes.bind(core),
  'GET /api/worktree-diff': (core: Core) => core.worktreeDiff.bind(core),
  'GET /api/scorecard': (core: Core) => core.scorecard.bind(core),
} as const

// Only this computer's own owner session reaches these; a phone gets 403 local-only.
const deviceRoutes = [
  'GET /api/devices',
  'POST /api/devices/code',
  'POST /api/devices/cancel',
  'POST /api/devices/remove',
  'PUT /api/devices/address',
]

// A proxy adds these to the request; a loopback Host carrying them did not come direct.
const proxyHeaders = [
  'x-forwarded-for',
  'x-forwarded-host',
  'x-forwarded-proto',
  'forwarded',
  'tailscale-user-login',
]
const loopbackNames = ['localhost', '127.0.0.1', '[::1]']
const addressMessage = 'Enter a private https address, like https://studio.example.com.'

type Options = {
  core: Core
  pairing: Pairing
  dist: string
  origin?: string
  // Where the starting address came from; a command address cannot be changed in Studio.
  source?: 'command' | 'saved'
  // The saved address and the port it was saved on; without origin, the saved address is off.
  saved?: { origin: string; port: number }
  // Saves a changed private address first; when it throws, the address stays as it was.
  onAddress?: (origin: string | null) => Promise<void>
  push?: Awaited<ReturnType<typeof pushService>>
}

type Scope = { name: string; secure: boolean }

const types: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.woff2': 'font/woff2',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.webmanifest': 'application/manifest+json',
}

async function asset(res: ServerResponse, dist: string, path: string) {
  const file = path === '/' || path === '/live' ? 'index.html' : path.slice(1)
  const type = types[extname(file)]
  if (!type || !/^(assets\/)?[\w.-]+$/.test(file)) throw new HostError(404, 'Not found.')
  const data = await readFile(join(dist, file)).catch(() => {
    throw new HostError(404, 'Asset unavailable.')
  })
  res.setHeader('Content-Type', type)
  res.end(file === 'index.html' ? data.toString().replace('<html ', '<html data-live="true" ') : data)
}

function json(res: ServerResponse, data: unknown, status = 200) {
  res.writeHead(status, { 'Content-Type': 'application/json' })
  res.end(JSON.stringify(data))
}

// Names the reason of a failed request without any value from the data; a schema gives paths only.
function failureReason(err: unknown) {
  if (err instanceof z.ZodError) {
    return err.issues
      .slice(0, 3)
      .map((issue) => issue.path.map(String).join('.') + ': ' + issue.message)
      .join('; ')
  }
  return err instanceof Error ? err.message : 'unknown error'
}

// The browser asks every few seconds, so a route that keeps failing is named once until it changes.
const failures = new Map<string, string>()

function logFailure(route: string, err: unknown) {
  const reason = failureReason(err)
  if (failures.get(route) === reason) return
  failures.set(route, reason)
  process.stderr.write('Studio host: ' + route + ' failed: ' + reason + '\n')
}

async function body(req: IncomingMessage) {
  if (req.headers['content-type'] !== 'application/json') throw new HostError(415, 'JSON required.')
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    if (size > 8192) throw new HostError(413, 'Request too large.')
    chunks.push(chunk)
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString()) as unknown
  } catch {
    throw new HostError(400, 'Invalid request.')
  }
}

// A missing or malformed header counts as the oldest client.
function clientNumber(req: IncomingMessage) {
  const value = req.headers['x-studio-client']
  return typeof value === 'string' && /^\d{1,9}$/.test(value) ? Number(value) : 0
}

function sessionId(req: IncomingMessage, name: string) {
  const part = req.headers.cookie
    ?.split(';')
    .map((s) => s.trim())
    .find((s) => s.startsWith(name + '='))
  return part?.slice(name.length + 1) ?? ''
}

function cookie({ name, secure }: Scope, id: string) {
  return (
    name +
    '=' +
    id +
    '; Path=/; HttpOnly; SameSite=Strict; Max-Age=' +
    (id ? 43200 : 0) +
    (secure ? '; Secure' : '')
  )
}

// Only an exact https origin: no path, no user info, and not a loopback name.
function privateOrigin(value: string) {
  let url: URL
  try {
    url = new URL(value)
  } catch {
    throw new HostError(400, addressMessage)
  }
  const loopback = loopbackNames.includes(url.hostname) || url.hostname.endsWith('.localhost')
  if (url.protocol !== 'https:' || url.origin !== value || loopback)
    throw new HostError(400, addressMessage)
  return url.origin
}

export function studioHost({
  core,
  pairing,
  origin,
  source,
  saved,
  onAddress,
  dist,
  push,
}: Options) {
  let external = origin ? new URL(origin) : null
  if (external && (external.protocol !== 'https:' || external.origin !== origin))
    throw Error('Set the exact private HTTPS origin without a path.')
  let addressSource = origin ? (source ?? 'command') : saved ? 'saved' : null
  // The address last saved, with its port; it is active only while external is set.
  let remembered = saved ?? null

  const port = () => {
    const address = server.address()
    if (!address || typeof address === 'string') throw new HostError(503, 'Host unavailable.')
    return address.port
  }

  function openLink(req: IncomingMessage, res: ServerResponse, scope: Scope) {
    const token = new URL(req.url ?? '', 'http://127.0.0.1').searchParams.get('token') ?? ''
    try {
      res.setHeader('Set-Cookie', cookie(scope, pairing.acceptLink(token)))
    } catch (err) {
      if (!(err instanceof HostError) || err.status !== 401) throw err
      res.writeHead(401, { 'Content-Type': 'text/html; charset=utf-8' })
      return res.end(
        '<!doctype html><meta charset="utf-8"><title>Studio</title><p>' + linkMessage + '</p>',
      )
    }
    res.writeHead(303, { Location: '/?opened=1' })
    res.end()
  }

  // Never carries a code, cookie or session token; only the code route returns a code.
  function overview(self: string) {
    const pending = pairing.pending()
    return {
      address: {
        origin: external?.origin ?? remembered?.origin ?? null,
        source: addressSource,
        active: external !== null,
        port: port(),
        savedPort: remembered?.port ?? null,
      },
      devices: pairing.active().map((device) => ({
        id: device.id,
        owner: !!device.ownerCookie,
        local: device.local,
        current: device.id === self,
        expires: device.expires,
      })),
      pending: pending && { access: pending.access, expires: pending.expires },
    }
  }

  async function deviceRoute(
    req: IncomingMessage,
    res: ServerResponse,
    route: string,
    device: Device,
    owner: string,
  ) {
    if (route === 'GET /api/devices') return json(res, overview(device.id))
    if (route === 'POST /api/devices/code') {
      const input = codeSchema.safeParse(await body(req))
      if (!input.success) throw new HostError(400, 'Choose viewer or owner access.')
      const { access } = input.data
      const issued = pairing.issueCode(access === 'owner' ? owner : undefined)
      const link = external ? external.origin + '/#pair=' + issued.code + '&access=' + access : null
      return json(res, { code: issued.code, expires: issued.expires, link })
    }
    if (route === 'POST /api/devices/cancel') {
      pairing.cancel()
      return json(res, { ok: true })
    }
    const input = removeSchema.safeParse(await body(req))
    if (!input.success) throw new HostError(400, 'Choose a device to remove.')
    const { id } = input.data
    if (id === 'all' || id === device.id)
      throw new HostError(400, 'This device cannot be removed from here.')
    if (!pairing.active().some((other) => other.id === id))
      throw new HostError(404, 'Device not found.')
    pairing.revoke(id)
    return json(res, { ok: true })
  }

  async function changeAddress(req: IncomingMessage, res: ServerResponse) {
    if (addressSource === 'command')
      throw new HostError(409, 'The address comes from the start command. Change it there.')
    const input = addressSchema.safeParse(await body(req))
    if (!input.success) throw new HostError(400, addressMessage)
    const next = input.data.origin === null ? null : privateOrigin(input.data.origin)
    // An active address saved on another port is saved again for this one.
    if (external && remembered?.port === port() && next === external.origin)
      return json(res, { ok: true })
    try {
      await onAddress?.(next)
    } catch {
      throw new HostError(500, 'Could not save the address. Nothing changed.')
    }
    external = next ? new URL(next) : null
    addressSource = next ? 'saved' : null
    remembered = next ? { origin: next, port: port() } : null
    pairing.endRemote()
    return json(res, { ok: true })
  }

  async function handle(req: IncomingMessage, res: ServerResponse) {
    const current = external
    const bound = port()
    const host = req.headers.host ?? ''
    const onPrivate = current !== null && host === current.host
    const onLoopback = ['127.0.0.1:' + bound, 'localhost:' + bound].includes(host)
    if (!onPrivate && !onLoopback) throw new HostError(403, 'Request origin refused.')
    if (onLoopback && proxyHeaders.some((name) => req.headers[name] !== undefined))
      throw new HostError(403, 'Request origin refused.')
    // Without an external origin, expected follows the request's own Host, so Origin must match it.
    const expected = onPrivate ? current : new URL('http://' + host)
    if (req.headers.origin && req.headers.origin !== expected.origin)
      throw new HostError(403, 'Request origin refused.')
    const scope: Scope = onPrivate
      ? { name: '__Host-studio', secure: true }
      : { name: 'studio_session_' + bound, secure: false }
    const path = req.url?.split('?')[0] ?? ''
    if (req.method === 'GET' && path === '/api/open') {
      if (onPrivate) throw new HostError(404, 'Not found.')
      return openLink(req, res, scope)
    }
    if (req.method === 'GET' && !path.startsWith('/api/')) return asset(res, dist, path)
    if (
      req.headers['x-studio'] !== '1' ||
      (req.method !== 'GET' && req.headers.origin !== expected.origin)
    )
      throw new HostError(403, 'Use Studio on this host.')
    const route = req.method + ' ' + path
    if (route === 'POST /api/pair') {
      const input = pairSchema.safeParse(await body(req))
      if (!input.success) throw new HostError(400, 'Enter the host code.')
      const session = pairing.accept(input.data.code, input.data.access)
      res.setHeader('Set-Cookie', cookie(scope, session))
      return json(res, { ok: true })
    }
    const id = sessionId(req, scope.name)
    const device = pairing.lookup(id)
    if (!device) throw new HostError(401, 'Pair with your computer to continue.')
    const paired = () => pairing.lookup(id) === device
    if (route === 'POST /api/forget') {
      pairing.revoke(device.id)
      res.setHeader('Set-Cookie', cookie(scope, ''))
      return json(res, { ok: true })
    }
    const auth = device.ownerCookie
    if (route === 'GET /api/snapshot') {
      if (clientNumber(req) < STUDIO_CLIENT)
        throw new HostError(426, 'This browser is out of date. Reload Studio.', 'browser-outdated')
      const snapshot = await core.snapshot()
      const authorized = !!auth && (await core.human(auth))
      const read = authorized && snapshot.roles.length ? await core.providers() : undefined
      const models = read?.models ?? []
      if (!paired()) throw new HostError(401, 'Pair again.')
      return json(res, {
        device: device.id,
        expires: device.expires,
        local: device.local,
        owner: authorized,
        canEdit: authorized && models.length > 0,
        snapshot: { ...snapshot, models },
        pushKey: authorized && push ? push.publicKey : null,
        subscribed: authorized && !!device.subscription,
        providers: read?.state,
      })
    }
    if (route === 'GET /api/settings') return json(res, await core.projectSettings())
    if (deviceRoutes.includes(route)) {
      if (!auth || onPrivate || !device.local || !(await core.human(auth)))
        throw new HostError(403, 'Devices can only be managed from this computer.', 'local-only')
      if (route === 'PUT /api/devices/address') return changeAddress(req, res)
      return deviceRoute(req, res, route, device, auth)
    }
    const owned = [
      'PUT /api/model',
      'POST /api/subscribe',
      'POST /api/unsubscribe',
      'GET /api/proofs',
      'GET /api/proof-file',
      'POST /api/proofs/decide',
      'POST /api/decide',
      'POST /api/review/bulk',
      'POST /api/review/bulk/undo',
      'POST /api/plan',
      'POST /api/agents/stop',
      'POST /api/task',
      'GET /api/worktrees',
      'GET /api/home',
      ...Object.keys(READS),
      'PUT /api/home',
      'PUT /api/settings',
    ]
    if (!owned.includes(route)) throw new HostError(404, 'Not found.')
    if (!auth) throw new HostError(403, 'Owner access is required.')
    const query = new URL(req.url ?? '', 'http://127.0.0.1').searchParams
    if (route in READS) {
      const read = READS[route as keyof typeof READS](core)
      return json(res, await read(auth, query, paired))
    }
    if (route === 'PUT /api/settings') {
      const saved = await core.saveProjectSettings(auth, await body(req), paired)
      if (!paired()) throw new HostError(401, 'Pair again.')
      return json(res, saved)
    }
    if (route === 'GET /api/worktrees') return json(res, await core.worktrees(auth, paired))
    if (route === 'GET /api/home') return json(res, await core.home(auth, paired))
    if (route === 'PUT /api/home')
      return json(res, await core.saveHome(auth, await body(req), paired))
    if (route === 'GET /api/proofs') {
      if (!(await core.human(auth)) || !paired()) throw new HostError(403, 'Owner access expired.')
      const proof = await core.proofs(query.get('task'))
      if (!paired()) throw new HostError(401, 'Pair again.')
      return json(res, proof)
    }
    if (route === 'GET /api/proof-file') {
      const file = await core.proofFile(auth, query)
      if (!paired()) throw new HostError(401, 'Pair again.')
      res.writeHead(200, {
        'Content-Type': file.type,
        ...(file.length ? { 'Content-Length': file.length } : {}),
      })
      file.body.on('error', () => res.destroy())
      return void file.body.pipe(res)
    }
    if (route === 'POST /api/proofs/decide') {
      await core.decide(auth, await body(req), paired)
      return json(res, { ok: true })
    }
    if (route === 'POST /api/decide') {
      const outcome = await core.decideRequest(auth, await body(req), paired)
      if (!paired()) throw new HostError(401, 'Pair again.')
      return json(res, outcome)
    }
    if (route === 'POST /api/review/bulk') {
      const outcome = await core.bulkReview(auth, await body(req), paired)
      if (!paired()) throw new HostError(401, 'Pair again.')
      return json(res, outcome)
    }
    if (route === 'POST /api/review/bulk/undo') {
      const outcome = await core.undoBulk(auth, await body(req), paired)
      if (!paired()) throw new HostError(401, 'Pair again.')
      return json(res, outcome)
    }
    if (route === 'POST /api/plan') {
      const outcome = await core.controlPlan(auth, await body(req), paired)
      if (!paired()) throw new HostError(401, 'Pair again.')
      return json(res, outcome)
    }
    if (route === 'POST /api/agents/stop') {
      const outcome = await core.stopAgents(auth, paired)
      if (!paired()) throw new HostError(401, 'Pair again.')
      return json(res, outcome)
    }
    if (route === 'POST /api/task') {
      const outcome = await core.controlTask(auth, await body(req), paired)
      if (!paired()) throw new HostError(401, 'Pair again.')
      return json(res, outcome)
    }
    if (route === 'PUT /api/model') {
      await core.change(auth, await body(req), paired)
      return json(res, { ok: true })
    }
    if (route === 'POST /api/subscribe' && push) {
      const input = await body(req)
      const current = await core.snapshot()
      if (!(await core.human(auth)) || !paired()) throw new HostError(403, 'Owner access expired.')
      subscribe(device, input, current.requests)
      return json(res, { ok: true })
    }
    if (route === 'POST /api/unsubscribe') {
      device.subscription = undefined
      return json(res, { ok: true })
    }
    throw new HostError(404, 'Not found.')
  }

  const server = createServer((req, res) => {
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('Referrer-Policy', 'no-referrer')
    res.setHeader('X-Frame-Options', 'DENY')
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; object-src 'none'; form-action 'self'",
    )
    const route = req.method + ' ' + (req.url?.split('?')[0] ?? '')
    handle(req, res)
      .then(() => failures.delete(route))
      .catch((err) => {
        if (err instanceof HostError) return json(res, { error: err.message, code: err.code }, err.status)
        logFailure(route, err)
        json(res, { error: 'Cannot read the current project from Core.' }, 503)
      })
  })

  let checking = false
  const timer = setInterval(async () => {
    const devices = pairing.active()
    if (!push || checking) return
    const subscribers = devices.filter((device) => device.subscription && device.ownerCookie)
    if (!subscribers.length) return
    checking = true
    try {
      const { requests } = await core.snapshot()
      for (const device of subscribers) {
        if (device.ownerCookie && (await core.human(device.ownerCookie)))
          await notify(device, requests, push.send)
      }
    } catch {
      console.warn('Core is unavailable. Checking for requests again shortly.')
    } finally {
      checking = false
    }
  }, 15000)
  timer.unref()
  server.once('close', () => clearInterval(timer))
  return server
}
