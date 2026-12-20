import { z } from 'zod'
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
import { activityData, ownerRequests, projectData, projectSchema } from './project.ts'

export class HostError extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

type Route = keyof typeof STUDIO_API_SCHEMAS

// Checks a Core response against the shared contract and names the route when it fails.
function validated(route: Route, raw: unknown) {
  if (STUDIO_API_SCHEMAS[route].safeParse(raw).success) return raw
  throw new HostError(502, 'Core sent an unexpected response for ' + route + '. Update nativ.')
}

function rethrowContract(err: unknown) {
  if (err instanceof HostError && err.status === 502) throw err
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

const id = z
  .string()
  .min(1)
  .max(200)
  .regex(/^[\w./:@+-]+$/)
const modelId = z
  .string()
  .min(1)
  .max(200)
  .regex(/^[\w./:@+\[\]-]+$/)
const level = z.enum(['low', 'medium', 'high', 'max'])
const roleSetting = z.object({ provider: id, model: modelId.nullable(), effort: level.nullable() })
const settingsSchema = z.object({
  ok: z.literal(true),
  settings: z.object({ roles: z.record(z.string(), roleSetting) }),
})
const providersSchema = z.object({
  ok: z.literal(true),
  providers: z.array(
    z.object({
      id,
      state: z.string(),
      models: z.array(
        z.object({ id: modelId, locked: z.boolean(), efforts: z.array(z.string()).nullish() }),
      ),
    }),
  ),
})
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

function settings(raw: unknown): Assignment[] {
  return Object.entries(settingsSchema.parse(raw).settings.roles)
    .filter(([role]) => allowedRoles.has(role))
    .map(([role, choice]) => ({ role, ...choice }))
}

function catalog(raw: unknown): CatalogItem[] {
  return providersSchema
    .parse(raw)
    .providers.filter((p) => p.state === 'connected')
    .flatMap((p) =>
      p.models
        .filter((m) => !m.locked)
        .map((model) => ({
          provider: p.id,
          id: model.id,
          efforts: level.options.filter((e) => model.efforts?.includes(e)),
        })),
    )
}

function matches(a: Assignment, b: Assignment) {
  return a.role === b.role && a.model === b.model && a.provider === b.provider && a.effort === b.effort
}

export class Core {
  readonly origin: string
  readonly project: string
  private updating = false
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
    return z.object({ human: z.literal(true) }).safeParse(response).success
  }

  private async plan() {
    const plan = projectSchema.parse(validated('GET /api/pipeline/tasks', await this.api('tasks')))
    if (plan.projectName !== this.project)
      throw new HostError(409, 'The connected project changed. Check the host.')
    return plan
  }

  private async readRoles() {
    if (this.info && Date.now() - this.info.at < 30000) return this.info.roles
    try {
      const roles = settings(validated('GET /api/pipeline/settings', await this.api('settings')))
      this.info = { at: Date.now(), roles }
      return roles
    } catch (err) {
      rethrowContract(err)
      // A provider outage must not suppress monitoring. An empty list disables all model controls.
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
      return models
    } catch (err) {
      rethrowContract(err)
      if (info) info.models = []
      return []
    }
  }

  private async read(): Promise<Snapshot> {
    const [plan, activity, attention, escalations, roles] = await Promise.all([
      this.plan(),
      this.api('activity?windowMinutes=60&limit=300'),
      this.api('attention').then((raw) => validated('GET /api/pipeline/attention', raw)),
      this.api('escalations?status=pending_review'),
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
      validated('PUT /api/pipeline/settings', result)
      if (!settings(result).some((r) => matches(r, next)))
        throw new HostError(409, 'Core did not confirm the change.')
    } finally {
      this.info = undefined
      this.updating = false
    }
  }
}
