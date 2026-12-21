import type { z } from 'zod'
import {
  changeSchema,
  snapshotSchema,
  type Assignment,
  type CatalogItem,
  type Snapshot,
} from '../src/live/contract.ts'
import {
  STUDIO_API_SCHEMAS,
  STUDIO_API_VERSION,
  checkCompatibility,
  versionResponse,
} from '../../src/modules/studio-api/index.ts'
import {
  activityData,
  checkedId,
  checkedModel,
  list,
  ownerRequests,
  projectData,
  projectName,
  record,
  text,
} from './project.ts'

export class HostError extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

type Route = keyof typeof STUDIO_API_SCHEMAS
type Parsed<R extends Route> = z.infer<(typeof STUDIO_API_SCHEMAS)[R]>

// Parses a Core response with the shared contract and names the route when it fails.
export function validated<R extends Route>(route: R, raw: unknown): Parsed<R> {
  const result = STUDIO_API_SCHEMAS[route].safeParse(raw)
  if (result.success) return result.data as Parsed<R>
  throw new HostError(502, 'Core sent an unexpected response for ' + route + '. Update nativ.')
}

function rethrowContract(err: unknown) {
  if (err instanceof HostError && err.status === 502) throw err
}

/** Core's route outages are logged once per message, and once more on recovery. */
function reportRoute(failed: Map<string, string>, route: string, err?: unknown) {
  if (!err) {
    if (failed.delete(route)) process.stderr.write('Studio host: ' + route + ' recovered\n')
    return
  }
  const message = err instanceof Error ? err.message : String(err)
  if (failed.get(route) === message) return
  failed.set(route, message)
  process.stderr.write('Studio host: ' + route + ' failed: ' + message + '\n')
}

/** Refuses a Core whose Studio API is missing or incompatible, so the UI is never served. */
export async function checkCoreVersion(origin: string) {
  const update = ' Update nativ, then start Studio again.'
  const response = await fetch(origin + '/api/pipeline/version', {
    redirect: 'error',
    signal: AbortSignal.timeout(5000),
  }).catch(() => {
    throw Error('Start nativ studio on the host and check --core-port.')
  })
  if (!response.ok) {
    await response.body?.cancel()
    throw Error(
      'Core has no Studio API version (GET /api/pipeline/version), so it is older than this Studio, ' +
        'which needs API ' + STUDIO_API_VERSION + '.' + update,
    )
  }
  const parsed = versionResponse.safeParse(await response.json().catch(() => null))
  if (!parsed.success)
    throw Error(
      'Core sent an unreadable Studio API version; this Studio needs API ' +
        STUDIO_API_VERSION + '.' + update,
    )
  const result = checkCompatibility(parsed.data.api, STUDIO_API_VERSION)
  if (result.ok) return parsed.data.api
  throw Error(
    'Core Studio API ' + parsed.data.api + ' is not compatible with this Studio (API ' +
      STUDIO_API_VERSION + '): ' + result.reason + '.' + update,
  )
}

/** Reads the project name from Core's tasks route; a bad shape names the route. */
export async function readProjectName(origin: string) {
  const response = await fetch(origin + '/api/pipeline/tasks', {
    redirect: 'error',
    signal: AbortSignal.timeout(5000),
  }).catch(() => {
    throw Error('Start nativ studio on the host and check --core-port.')
  })
  if (!response.ok) {
    await response.body?.cancel()
    throw Error('Core is unavailable (GET /api/pipeline/tasks). Check --core-port.')
  }
  const raw = await response.json().catch(() => null)
  return projectName(validated('GET /api/pipeline/tasks', raw))
}

type Level = Assignment['effort'] & string
const LEVELS: Level[] = ['low', 'medium', 'high', 'max']
const allowedRoles = new Set([
  'worker',
  'pm',
  'architect',
  'explorer',
  'researcher',
  'documenter',
  'verifier',
  'triage',
])

function nullableModel(value: unknown) {
  if (value === null) return null
  return checkedModel(value, 'model')
}

function nullableLevel(value: unknown): Level | null {
  if (value === null) return null
  const found = LEVELS.find((level) => level === value)
  if (found) return found
  throw Error('Core sent an unexpected effort')
}

function settings(parsed: { settings: Record<string, unknown> }): Assignment[] {
  const roles = record(parsed.settings.roles, 'roles')
  return Object.entries(roles)
    .map(([role, raw]) => {
      const choice = record(raw, 'role setting')
      return {
        role,
        provider: checkedId(choice.provider, 'provider'),
        model: nullableModel(choice.model),
        effort: nullableLevel(choice.effort),
      }
    })
    .filter((assignment) => allowedRoles.has(assignment.role))
}

function efforts(value: unknown) {
  if (value === null || value === undefined) return []
  return list(value, 'efforts').map((item) => text(item, 'effort'))
}

function catalog(parsed: Parsed<'GET /api/pipeline/providers'>): CatalogItem[] {
  return parsed.providers
    .map((p) => ({ ...p, id: checkedId(p.id, 'provider') }))
    .filter((p) => p.state === 'connected')
    .flatMap((p) =>
      p.models
        .map((m) => ({ ...m, id: checkedModel(m.id, 'model') }))
        .filter((m) => !m.locked)
        .map((model) => {
          const offered = efforts(record(model, 'model').efforts)
          return { provider: p.id, id: model.id, efforts: LEVELS.filter((e) => offered.includes(e)) }
        }),
    )
}

function matches(a: Assignment, b: Assignment) {
  return a.role === b.role && a.model === b.model && a.provider === b.provider && a.effort === b.effort
}

export class Core {
  readonly origin: string
  readonly project: string
  private updating = false
  private failed = new Map<string, string>()
  private info?: { at: number; roles: Assignment[]; models?: CatalogItem[] }
  private pending?: Promise<Snapshot>

  constructor(port: number, project: string) {
    if (!Number.isInteger(port) || port < 1 || port > 65535 || !project.trim())
      throw Error('Invalid Core target')
    this.origin = 'http://127.0.0.1:' + port
    this.project = project
  }

  private async api(path: string, cookie?: string, body?: unknown): Promise<unknown> {
    const response = await fetch(this.origin + '/api/pipeline/' + path, {
      method: body ? 'PUT' : 'GET',
      headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      redirect: 'error',
      signal: AbortSignal.timeout(10000),
    })
    if (!response.ok) {
      await response.body?.cancel()
      if (response.status === 403) throw new HostError(403, 'Core requires a new owner session.')
      if (body && response.status === 400)
        throw new HostError(422, 'Core declined this assignment. Check available models.')
      throw new HostError(503, 'Core is unavailable.')
    }
    return response.json()
  }

  async authorize(launchLink: string) {
    const url = new URL(launchLink)
    const key = url.searchParams.get('key')
    if (url.origin !== this.origin || url.pathname !== '/' || !key || !/^[a-f0-9]{64}$/.test(key))
      throw Error('Invalid launch link')
    const cookie = 'nativ_studio_key=' + key
    if (!(await this.human(cookie))) throw Error('Core refused owner access')
    await this.plan()
    return cookie
  }

  async human(cookie: string) {
    const response = validated('GET /api/pipeline/session', await this.api('session', cookie))
    return response.human
  }

  private async plan() {
    const plan = validated('GET /api/pipeline/tasks', await this.api('tasks'))
    if (projectName(plan) !== this.project)
      throw new HostError(409, 'The connected project changed. Check the host.')
    return plan
  }

  private async readRoles() {
    if (this.info && Date.now() - this.info.at < 30000) return this.info.roles
    try {
      const roles = settings(validated('GET /api/pipeline/settings', await this.api('settings')))
      this.info = { at: Date.now(), roles }
      reportRoute(this.failed, 'GET /api/pipeline/settings')
      return roles
    } catch (err) {
      rethrowContract(err)
      reportRoute(this.failed, 'GET /api/pipeline/settings', err)
      // nativ-allow-fallback: the owner chose a degraded dashboard over a blank one.
      this.info = { at: Date.now(), roles: [], models: [] }
      return []
    }
  }

  async availableModels() {
    const info = this.info
    if (info?.models) return info.models
    try {
      const models = catalog(validated('GET /api/pipeline/providers', await this.api('providers')))
      if (info) info.models = models
      reportRoute(this.failed, 'GET /api/pipeline/providers')
      return models
    } catch (err) {
      rethrowContract(err)
      reportRoute(this.failed, 'GET /api/pipeline/providers', err)
      // nativ-allow-fallback: the owner chose a degraded dashboard over a blank one.
      if (info) info.models = []
      return []
    }
  }

  private async read(): Promise<Snapshot> {
    const [plan, activity, attention, escalations, roles] = await Promise.all([
      this.plan(),
      this.api('activity?windowMinutes=60&limit=300').then((raw) =>
        validated('GET /api/pipeline/activity', raw),
      ),
      this.api('attention').then((raw) => validated('GET /api/pipeline/attention', raw)),
      this.api('escalations?status=pending_review').then((raw) =>
        validated('GET /api/pipeline/escalations', raw),
      ),
      this.readRoles(),
    ])
    return snapshotSchema.parse({
      ...projectData(plan),
      ...activityData(activity),
      requests: ownerRequests(attention, escalations),
      roles,
      models: [],
      at: Date.now(),
    })
  }

  snapshot() {
    this.pending ??= this.read().finally(() => {
      this.pending = undefined
    })
    return this.pending
  }

  async change(cookie: string, payload: unknown, stillPaired: () => boolean) {
    const parsed = changeSchema.safeParse(payload)
    if (!parsed.success) throw new HostError(400, 'Invalid assignment.')
    const { expected, next } = parsed.data
    if (this.updating) throw new HostError(409, 'A change is in progress. Check the current assignment.')
    this.updating = true
    try {
      const [roles, models] = await Promise.all([
        this.api('settings').then((raw) => settings(validated('GET /api/pipeline/settings', raw))),
        this.api('providers').then((raw) => catalog(validated('GET /api/pipeline/providers', raw))),
      ])
      if (!roles.some((r) => matches(r, expected)) || next.role !== expected.role)
        throw new HostError(409, 'The assignment changed. Reopen the role to review it.')
      const selected = models.find((m) => m.provider === next.provider && m.id === next.model)
      if (!selected || (next.effort && !selected.efforts.includes(next.effort)))
        throw new HostError(422, 'Choose an available model and effort.')
      await this.plan()
      if (!(await this.human(cookie)) || !stillPaired())
        throw new HostError(403, 'Owner access expired.')
      const { role, provider, model, effort } = next
      const result = await this.api('settings', cookie, {
        settings: { roles: { [role]: { provider, model, effort } } },
      })
      const saved = validated('PUT /api/pipeline/settings', result)
      if (!settings(saved).some((r) => matches(r, next)))
        throw new HostError(409, 'Core did not confirm the change.')
    } finally {
      this.info = undefined
      this.updating = false
    }
  }
}
