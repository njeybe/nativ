import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { readFile } from 'node:fs/promises'
import { extname, join } from 'node:path'
import { z } from 'zod'
import { STUDIO_CLIENT } from '../src/live/contract.ts'
import { Core, HostError } from './core.ts'
import { Pairing, linkMessage } from './pairing.ts'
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

type Options = {
  core: Core
  pairing: Pairing
  dist: string
  origin?: string
  push?: Awaited<ReturnType<typeof pushService>>
}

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

export function studioHost({ core, pairing, origin, dist, push }: Options) {
  const external = origin ? new URL(origin) : null
  if (external && (external.protocol !== 'https:' || external.origin !== origin))
    throw Error('Set the exact private HTTPS origin without a path.')
  // Browser cookies ignore ports, so the name carries the port when no external origin is set.
  const cookieName = () => {
    if (external) return '__Host-studio'
    const address = server.address()
    if (!address || typeof address === 'string') throw new HostError(503, 'Host unavailable.')
    return 'studio_session_' + address.port
  }
  const cookie = (id: string) =>
    cookieName() +
    '=' +
    id +
    '; Path=/; HttpOnly; SameSite=Strict; Max-Age=' +
    (id ? 43200 : 0) +
    (external ? '; Secure' : '')

  function openLink(req: IncomingMessage, res: ServerResponse) {
    if (external) throw new HostError(404, 'Not found.')
    const token = new URL(req.url ?? '', 'http://127.0.0.1').searchParams.get('token') ?? ''
    try {
      res.setHeader('Set-Cookie', cookie(pairing.acceptLink(token)))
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

  async function handle(req: IncomingMessage, res: ServerResponse) {
    const address = server.address()
    if (!address || typeof address === 'string') throw new HostError(503, 'Host unavailable.')
    const loopback = ['127.0.0.1:' + address.port, 'localhost:' + address.port]
    const host = req.headers.host ?? ''
    // Without an external origin, expected follows the request's own Host, so Origin must match it.
    const expected = external ?? (loopback.includes(host) ? new URL('http://' + host) : null)
    if (!expected || host !== expected.host)
      throw new HostError(403, 'Request origin refused.')
    if (req.headers.origin && req.headers.origin !== expected.origin)
      throw new HostError(403, 'Request origin refused.')
    const path = req.url?.split('?')[0] ?? ''
    if (req.method === 'GET' && path === '/api/open') return openLink(req, res)
    if (req.method === 'GET' && !path.startsWith('/api/')) return asset(res, dist, path)
    if (
      req.headers['x-studio'] !== '1' ||
      (req.method !== 'GET' && req.headers.origin !== expected.origin)
    )
      throw new HostError(403, 'Use Studio on this host.')
    const route = req.method + ' ' + path
    if (route === 'POST /api/pair') {
      const input = z.strictObject({ code: z.string() }).safeParse(await body(req))
      if (!input.success) throw new HostError(400, 'Enter the host code.')
      res.setHeader('Set-Cookie', cookie(pairing.accept(input.data.code)))
      return json(res, { ok: true })
    }
    const id = sessionId(req, cookieName())
    const device = pairing.lookup(id)
    if (!device) throw new HostError(401, 'Pair with your computer to continue.')
    const paired = () => pairing.lookup(id) === device
    if (route === 'POST /api/forget') {
      pairing.revoke(device.id)
      res.setHeader('Set-Cookie', cookie(''))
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
        owner: authorized,
        canEdit: authorized && models.length > 0,
        snapshot: { ...snapshot, models },
        pushKey: authorized && push ? push.publicKey : null,
        subscribed: authorized && !!device.subscription,
        providers: read?.state,
      })
    }
    if (route === 'GET /api/settings') return json(res, await core.projectSettings())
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
    handle(req, res).catch((err) => {
      if (err instanceof HostError) json(res, { error: err.message, code: err.code }, err.status)
      else json(res, { error: 'Cannot read the current project from Core.' }, 503)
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
