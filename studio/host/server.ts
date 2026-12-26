import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { readFile } from 'node:fs/promises'
import { extname, join } from 'node:path'
import { z } from 'zod'
import { STUDIO_CLIENT } from '../src/live/contract.ts'
import { ACTIONS } from './actions.ts'
import { type Confirm } from './confirm.ts'
import {
  CREDENTIAL_ROUTES,
  DEFAULT_LIMITS,
  WaitError,
  credentialRoute,
  type ConnectJob,
} from './credentials.ts'
import { Core, HostError, SIGN_IN_AGAIN, signInAgain } from './core.ts'
import { Sessions, linkMessage, type Session } from './sessions.ts'

// Detail reads are fetched on demand for the owner and never join the offline snapshot.
const READS = {
  'GET /api/runs': (core: Core) => core.runs.bind(core),
  'GET /api/logs': (core: Core) => core.logs.bind(core),
  'GET /api/transcript': (core: Core) => core.runTranscript.bind(core),
  'GET /api/lane-transcript': (core: Core) => core.laneTranscript.bind(core),
  'GET /api/changes': (core: Core) => core.changes.bind(core),
  'GET /api/worktree-diff': (core: Core) => core.worktreeDiff.bind(core),
  'GET /api/scorecard': (core: Core) => core.scorecard.bind(core),
  'GET /api/report': (core: Core) => core.report.bind(core),
} as const

const ownerRoutes = [
  'PUT /api/model',
  'GET /api/proofs',
  'GET /api/proof-file',
  'POST /api/proofs/decide',
  'POST /api/decide',
  'POST /api/explanations/request',
  'POST /api/review/bulk',
  'POST /api/review/bulk/undo',
  'POST /api/plan',
  'POST /api/agents/stop',
  'POST /api/task',
  'GET /api/worktrees',
  'GET /api/home',
  ...Object.keys(READS),
  ...Object.keys(ACTIONS),
  ...CREDENTIAL_ROUTES,
  'PUT /api/home',
  'PUT /api/settings',
]

// Every route the host answers; any other path is 404, signed in or not.
const signedInRoutes = [
  'GET /api/snapshot',
  'GET /api/settings',
  ...ownerRoutes,
]

// A proxy adds these to the request; a loopback Host carrying them did not come direct.
const proxyHeaders = [
  'x-forwarded-for',
  'x-forwarded-host',
  'x-forwarded-proto',
  'forwarded',
  'tailscale-user-login',
]

type Options = {
  core: Core
  sessions: Sessions
  dist: string
  // Absent when no terminal can show a code, so key changes are refused.
  confirm?: Confirm
  limits?: typeof DEFAULT_LIMITS
}

const types: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.woff2': 'font/woff2',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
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

function sessionKey(req: IncomingMessage, name: string) {
  const part = req.headers.cookie
    ?.split(';')
    .map((s) => s.trim())
    .find((s) => s.startsWith(name + '='))
  return part?.slice(name.length + 1) ?? ''
}

// A plain page with no script; its style is allowed by the page's CSP.
function linkPage(message: string) {
  const style =
    'body{margin:0;min-height:100vh;display:grid;place-items:center;font:16px/1.5 system-ui,sans-serif;' +
    'background:#fff;color:#111}' +
    '@media (prefers-color-scheme:dark){body{background:#111;color:#eee}}' +
    'main{max-width:28rem;padding:1.5rem;text-align:center}'
  return (
    '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width">' +
    '<title>Studio</title><style>' + style + '</style>' +
    '<main><h1>Studio</h1><p>' + message + '</p></main>'
  )
}

// No Max-Age: the browser keeps it until Studio stops, like the host's sessions.
function cookie(name: string, key: string) {
  return name + '=' + key + '; Path=/; HttpOnly; SameSite=Strict'
}

function redirect(res: ServerResponse, location: string) {
  res.writeHead(303, { Location: location })
  res.end()
}

export function studioHost({ core, sessions, dist, confirm, limits = DEFAULT_LIMITS }: Options) {
  const connects = new Map<string, ConnectJob>()
  const port = () => {
    const address = server.address()
    if (!address || typeof address === 'string') throw new HostError(503, 'Studio unavailable.')
    return address.port
  }

  function openLink(req: IncomingMessage, res: ServerResponse, name: string) {
    const token = new URL(req.url ?? '', 'http://127.0.0.1').searchParams.get('token') ?? ''
    if (!sessions.hasLink(token)) {
      res.writeHead(401, { 'Content-Type': 'text/html; charset=utf-8' })
      return res.end(linkPage(linkMessage))
    }
    // A browser that is already signed in goes straight to Studio, with no second session.
    if (sessions.lookup(sessionKey(req, name))) return redirect(res, '/')
    res.setHeader('Set-Cookie', cookie(name, sessions.acceptLink(token)))
    redirect(res, '/?opened=1')
  }

  async function handle(req: IncomingMessage, res: ServerResponse) {
    const bound = port()
    const host = req.headers.host ?? ''
    if (host !== '127.0.0.1:' + bound && host !== 'localhost:' + bound)
      throw new HostError(403, 'Request origin refused.')
    if (proxyHeaders.some((name) => req.headers[name] !== undefined))
      throw new HostError(403, 'Request origin refused.')
    const expected = new URL('http://' + host)
    if (req.headers.origin && req.headers.origin !== expected.origin)
      throw new HostError(403, 'Request origin refused.')
    const name = 'studio_session_' + bound
    const path = req.url?.split('?')[0] ?? ''
    if (req.method === 'GET' && path === '/api/open') return openLink(req, res, name)
    if (req.method === 'GET' && !path.startsWith('/api/')) return asset(res, dist, path)
    if (
      req.headers['x-studio'] !== '1' ||
      (req.method !== 'GET' && req.headers.origin !== expected.origin)
    )
      throw new HostError(403, 'Use Studio in this browser.')
    const route = req.method + ' ' + path
    if (!signedInRoutes.includes(route)) throw new HostError(404, 'Not found.')
    const key = sessionKey(req, name)
    const session = sessions.lookup(key)
    if (!session) throw new HostError(401, 'Sign in on this computer to continue.')
    return signedRoute(req, res, route, session, key)
  }

  async function signedRoute(
    req: IncomingMessage,
    res: ServerResponse,
    route: string,
    session: Session,
    key: string,
  ) {
    const signed = () => sessions.lookup(key) === session
    const auth = session.ownerCookie
    if (route === 'GET /api/snapshot') {
      if (clientNumber(req) < STUDIO_CLIENT)
        throw new HostError(426, 'This browser is out of date. Reload Studio.', 'browser-outdated')
      const snapshot = await core.snapshot()
      const authorized = !!auth && (await core.human(auth))
      const read = authorized && snapshot.roles.length ? await core.providers() : undefined
      const models = read?.models ?? []
      if (!signed()) throw new HostError(401, signInAgain)
      return json(res, {
        device: session.id,
        owner: authorized,
        canEdit: authorized && models.length > 0,
        snapshot: { ...snapshot, models },
        providers: read?.state,
      })
    }
    if (route === 'GET /api/settings') return json(res, await core.projectSettings())
    if (!auth) {
      throw new HostError(403, 'This Studio is read-only. To make changes, run nativ studio in a terminal.')
    }
    const query = new URL(req.url ?? '', 'http://127.0.0.1').searchParams
    if (CREDENTIAL_ROUTES.includes(route)) {
      const payload = req.method === 'POST' ? await body(req) : undefined
      const input = { core, cookie: auth, signed, session: session.id, confirm, connects, limits, payload, query }
      return json(res, await credentialRoute(route as (typeof CREDENTIAL_ROUTES)[number], input))
    }
    if (route in ACTIONS) {
      const payload = req.method === 'POST' ? await body(req) : undefined
      return json(res, await ACTIONS[route]({ core, cookie: auth, signed, query, payload }))
    }
    if (route in READS) {
      const read = READS[route as keyof typeof READS](core)
      return json(res, await read(auth, query, signed))
    }
    if (route === 'PUT /api/settings') {
      const saved = await core.saveProjectSettings(auth, await body(req), signed)
      if (!signed()) throw new HostError(401, signInAgain)
      return json(res, saved)
    }
    if (route === 'GET /api/worktrees') return json(res, await core.worktrees(auth, signed))
    if (route === 'GET /api/home') return json(res, await core.home(auth, signed))
    if (route === 'PUT /api/home')
      return json(res, await core.saveHome(auth, await body(req), signed))
    if (route === 'GET /api/proofs') {
      if (!(await core.human(auth)) || !signed()) {
        throw new HostError(403, SIGN_IN_AGAIN)
      }
      const proof = await core.proofs(query.get('task'))
      if (!signed()) throw new HostError(401, signInAgain)
      return json(res, proof)
    }
    if (route === 'GET /api/proof-file') {
      const file = await core.proofFile(auth, query)
      if (!signed()) throw new HostError(401, signInAgain)
      res.writeHead(200, {
        'Content-Type': file.type,
        ...(file.length ? { 'Content-Length': file.length } : {}),
      })
      file.body.on('error', () => res.destroy())
      return void file.body.pipe(res)
    }
    if (route === 'POST /api/proofs/decide') {
      await core.decide(auth, await body(req), signed)
      return json(res, { ok: true })
    }
    if (route === 'POST /api/decide') {
      const outcome = await core.decideRequest(auth, await body(req), signed)
      if (!signed()) throw new HostError(401, signInAgain)
      return json(res, outcome)
    }
    if (route === 'POST /api/explanations/request') {
      const outcome = await core.requestExplanation(auth, await body(req), signed)
      if (!signed()) throw new HostError(401, signInAgain)
      return json(res, outcome)
    }
    if (route === 'POST /api/review/bulk') {
      const outcome = await core.bulkReview(auth, await body(req), signed)
      if (!signed()) throw new HostError(401, signInAgain)
      return json(res, outcome)
    }
    if (route === 'POST /api/review/bulk/undo') {
      const outcome = await core.undoBulk(auth, await body(req), signed)
      if (!signed()) throw new HostError(401, signInAgain)
      return json(res, outcome)
    }
    if (route === 'POST /api/plan') {
      const outcome = await core.controlPlan(auth, await body(req), signed)
      if (!signed()) throw new HostError(401, signInAgain)
      return json(res, outcome)
    }
    if (route === 'POST /api/agents/stop') {
      const outcome = await core.stopAgents(auth, signed)
      if (!signed()) throw new HostError(401, signInAgain)
      return json(res, outcome)
    }
    if (route === 'POST /api/task') {
      const outcome = await core.controlTask(auth, await body(req), signed)
      if (!signed()) throw new HostError(401, signInAgain)
      return json(res, outcome)
    }
    if (route === 'PUT /api/model') {
      await core.change(auth, await body(req), signed)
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
        if (err instanceof WaitError) {
          return json(res, { error: err.message, retryAfter: err.retryAfter }, err.status)
        }
        if (err instanceof HostError) return json(res, { error: err.message, code: err.code }, err.status)
        logFailure(route, err)
        json(res, { error: 'Cannot read the current project from Core.' }, 503)
      })
  })

  return server
}
