import { Readable } from 'node:stream'
import type { ReadableStream as NodeStream } from 'node:stream/web'
import { z } from 'zod'
import {
  changeSchema,
  decisionSchema,
  planSchema,
  proofSchema,
  snapshotSchema,
  type Assignment,
  type PlanState,
  type CatalogItem,
  type Proof,
  type RequestCard,
  type Snapshot,
} from '../src/live/contract.ts'
import { PROJECT_SETTINGS, projectSetting, settingError } from '../src/live/project-settings.ts'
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
  decidedHistory,
  isRecord,
  list,
  ownerRequests,
  bulkEligible,
  plainExplanation,
  projectData,
  projectName,
  record,
  reviewTaskIds,
  screenItems,
  styleItems,
  text,
  type ProofRead,
} from './project.ts'
import {
  decisionCards,
  explainable,
  explanationKind,
  requestRaw,
  type ExplanationRead,
} from './decisions.ts'

export class HostError extends Error {
  status: number
  code?: string
  constructor(status: number, message: string, code?: string) {
    super(message)
    this.status = status
    this.code = code
  }
}

export type ProviderState = 'ok' | 'failed' | 'none'

type Route = keyof typeof STUDIO_API_SCHEMAS
type Parsed<R extends Route> = z.infer<(typeof STUDIO_API_SCHEMAS)[R]>

// Parses a Core response with the shared contract and names the route when it fails.
export function validated<R extends Route>(route: R, raw: unknown): Parsed<R> {
  const result = STUDIO_API_SCHEMAS[route].safeParse(raw)
  if (result.success) return result.data as Parsed<R>
  throw new HostError(502, 'Core sent an unexpected response for ' + route + '. Update nativ.')
}

// A Core that fails or cannot be reached is named as such; other refusals stay unnamed.
function coreDown(status: number) {
  return new HostError(503, 'Core is unavailable.', status >= 500 ? 'core-unavailable' : undefined)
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

// Proof reads a snapshot runs at once; each task's read happens once per snapshot.
const SCREEN_READS = 4

/** Maps items with at most `limit` reads in flight; results keep the order of the items. */
async function inTurns<T, R>(items: T[], limit: number, read: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = []
  let next = 0
  const worker = async () => {
    while (next < items.length) {
      const index = next++
      results[index] = await read(items[index])
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker))
  return results
}

/** Refuses a Core whose Studio API is missing or incompatible, so the UI is never served. */
export async function checkCoreVersion(origin: string) {
  const update = ' Update nativ, then start Studio again.'
  const response = await fetch(origin + '/api/pipeline/version', {
    redirect: 'error',
    signal: AbortSignal.timeout(5000),
  }).catch(() => {
    throw Error('Start nativ studio on this computer and check --core-port.')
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

/** True or false only when Core sent a readable API version; null when it could not tell. */
async function incompatibleCore(origin: string) {
  try {
    const response = await fetch(origin + '/api/pipeline/version', {
      redirect: 'error',
      signal: AbortSignal.timeout(5000),
    })
    if (!response.ok) {
      await response.body?.cancel()
      return null
    }
    const parsed = versionResponse.safeParse(await response.json())
    if (!parsed.success) return null
    return !checkCompatibility(parsed.data.api, STUDIO_API_VERSION).ok
  } catch {
    // A network failure or malformed body never proves a version problem.
    return null
  }
}

// Resolves when the read ends or after ms, whichever comes first; the timer is cleared either way.
async function waitUpTo(read: Promise<void>, ms: number) {
  let timer: ReturnType<typeof setTimeout> | undefined
  const limit = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, ms)
  })
  try {
    await Promise.race([read, limit])
  } finally {
    clearTimeout(timer)
  }
}

function failedValidation(err: unknown) {
  if (err instanceof z.ZodError) return true
  return err instanceof HostError && err.status === 502
}

/** Reads the project name from Core's tasks route; a bad shape names the route. */
export async function readProjectName(origin: string) {
  const response = await fetch(origin + '/api/pipeline/tasks', {
    redirect: 'error',
    signal: AbortSignal.timeout(5000),
  }).catch(() => {
    throw Error('Start nativ studio on this computer and check --core-port.')
  })
  if (!response.ok) {
    await response.body?.cancel()
    throw Error('Core is unavailable (GET /api/pipeline/tasks). Check --core-port.')
  }
  const raw = await response.json().catch(() => null)
  return projectName(validated('GET /api/pipeline/tasks', raw))
}

type Providers = { models: CatalogItem[]; state: ProviderState }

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

function connected(parsed: Parsed<'GET /api/pipeline/providers'>) {
  return parsed.providers
    .map((p) => ({ ...p, id: checkedId(p.id, 'provider') }))
    .filter((p) => p.state === 'connected')
}

function catalog(parsed: Parsed<'GET /api/pipeline/providers'>): CatalogItem[] {
  return connected(parsed)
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

const ARTIFACT_TYPES: Record<string, string> = {
  '.png': 'image/png',
  '.webm': 'video/webm',
  '.json': 'application/json',
}

// Names become a Core query and a file path, so no separators or dot segments may pass.
function segment(value: unknown, what: string): string {
  const found = typeof value === 'string' ? value : ''
  const plain = /^[\w.:@+-]{1,200}$/.test(found) && !found.includes('..')
  if (!plain) throw new HostError(400, 'Invalid ' + what + '.')
  return found
}

function fileName(value: unknown) {
  const found = segment(value, 'file')
  const type = ARTIFACT_TYPES[found.slice(found.lastIndexOf('.')).toLowerCase()]
  if (!type || !/^[\w.-]+$/.test(found)) throw new HostError(400, 'Invalid file.')
  return { name: found, type }
}

const ARTIFACT_KINDS = ['screenshot', 'recording', 'requests', 'console'] as const

function artifactKind(value: unknown) {
  const found = ARTIFACT_KINDS.find((kind) => kind === value)
  if (found) return found
  throw new HostError(502, 'Core sent an unexpected artifact kind. Update nativ.')
}

function proofView(parsed: Parsed<'GET /api/pipeline/proofs'>): Proof {
  const criteria = parsed.criteria.map((c) => ({
    id: checkedId(c.id, 'criterion id'),
    text: c.text,
    outcome: checkedId(c.outcome, 'outcome'),
    reason: c.reason ?? null,
    stale: c.stale,
    manualReview: c.manualReview === true,
    // A stale manual criterion needs a new decision; an older Core omits manualReview.
    review: c.outcome === 'review' || (c.manualReview === true && c.stale),
    artifacts: c.artifacts.map((a) => {
      const raw = record(a, 'artifact')
      return {
        check: segment(raw.check, 'check'),
        kind: artifactKind(raw.kind),
        name: fileName(a.file).name,
        size: raw.bytes as number,
      }
    }),
  }))
  return proofSchema.parse({
    task: checkedId(parsed.task, 'task id'),
    attempt: parsed.attempt === null ? null : segment(parsed.attempt, 'attempt'),
    criteria,
  })
}

// Core answers 400 for a missing task, run or worktree; the owner sees 404.
const MISSING_CODES = ['TASK_NOT_FOUND', 'RUN_NOT_FOUND', 'WORKTREE_NOT_FOUND', 'TRANSCRIPT_NOT_FOUND']
const KINDS = ['brief', 'say', 'tool', 'edit', 'owner', 'check', 'status']

const homeInput = z.strictObject({
  tiles: z.array(z.string().min(1).max(40)).max(20),
  density: z.string().min(1).max(40),
})

const valuesInput = z.strictObject({ values: z.record(z.string(), z.unknown()) })

function pick(source: Record<string, unknown>, key: string) {
  let value: unknown = source
  for (const part of key.split('.')) value = isRecord(value) ? value[part] : undefined
  return value
}

function nest(values: Record<string, number>) {
  const out: Record<string, Record<string, number>> = {}
  for (const [key, value] of Object.entries(values)) {
    const [section, field] = key.split('.')
    out[section] = { ...out[section], [field]: value }
  }
  return out
}

function flag(value: string | null) {
  return value === '1' || value === 'true' ? 'true' : 'false'
}

function count(value: string | null, what: string, max: number) {
  const found = Number(value)
  if (!Number.isInteger(found) || found < 0 || found > max) throw new HostError(400, 'Invalid ' + what + '.')
  return String(found)
}

function branchName(value: unknown) {
  const found = typeof value === 'string' ? value : ''
  const plain = /^[\w.@+-]+(\/[\w.@+-]+)*$/.test(found) && found.length <= 200 && !found.includes('..')
  if (!plain) throw new HostError(400, 'Invalid branch.')
  return found
}

async function coreCode(response: Response) {
  const raw: unknown = await response.json().catch(() => null)
  return isRecord(raw) && typeof raw.code === 'string' ? raw.code : ''
}

type ExplanationItem = Parsed<'GET /api/pipeline/explanations'>['explanations'][number]

// A withheld explanation (a field the display rules refuse) counts as none, so it cannot be approved.
function explanationRead(item: ExplanationItem | undefined): ExplanationRead {
  if (!item) throw new HostError(502, 'Core sent an unexpected response for GET /api/pipeline/explanations.')
  const explanation = item.explanation ? plainExplanation(item.explanation) : null
  if (item.state === 'current' && explanation) return { state: 'current', explanation }
  return { state: item.state === 'stale' ? 'stale' : 'none', explanation: null }
}

const REPORT_PERIODS = ['this-week', 'last-week', 'milestone'] as const
const TIME_ZONE = /^[A-Za-z0-9_+/-]{1,64}$/
const explanationInput = z.strictObject({
  id: z.string().min(1).max(220),
  version: z.string().max(64).nullable(),
})

const UNDO_ERRORS: Record<number, string> = {
  404: 'Core has no such batch.',
  409: 'This batch was already undone.',
  410: 'The undo window has passed.',
}

const STATES = {
  Running: 'running',
  Queued: 'waiting',
  Blocked: 'blocked',
  Done: 'done',
  Dropped: 'dropped',
} as const

const decideInput = z.strictObject({
  id: z.string().min(1).max(220),
  decision: z.enum(['approve', 'reject']),
  note: z.string().max(500).optional(),
  // The fingerprint of the stamp the owner saw; a different one means the item changed since.
  version: z.string().max(64).nullable(),
})
const bulkItem = z.strictObject({
  id: z.string().min(1).max(220),
  version: z.string().max(64).nullable(),
})
const bulkInput = z.strictObject({ items: z.array(bulkItem).min(1).max(100) })
const undoInput = z.strictObject({ batchId: z.string().min(1).max(200) })

function splitId(value: string) {
  const [prefix, ...rest] = value.split('/')
  const known = ['access', 'review', 'plan', 'lesson'].includes(prefix)
  if (!known || rest.length !== 1) throw new HostError(400, 'Invalid request id.')
  if (prefix === 'access') throw new HostError(403, 'Review on this computer')
  return { prefix, raw: segment(rest[0], 'request id') }
}

const planInput = z.strictObject({ action: z.enum(['run', 'pause', 'resume', 'stop']) })
const taskInput = z.strictObject({
  action: z.enum(['claim', 'run', 'stop']),
  taskId: z.string().min(1).max(200),
})
const PLAN_ROUTES = {
  run: ['queue/start', {}],
  pause: ['queue/pause', { resume: false }],
  resume: ['queue/pause', { resume: true }],
  stop: ['queue/stop', {}],
} as const
const STALE = 'This request changed. Review it again.'
export const signInAgain = 'Sign in again on this computer.'
export const SIGN_IN_AGAIN = 'Sign in again to make changes. Run nativ studio in your project folder.'
// Reads skip Core's provider check, which can outlast the host's 10 second request limit.
const READ_SETTINGS = 'settings?check=0'
// Core's provider check runs up to 20 seconds, so this route gets more time than the 10 second default.
const PROVIDERS_LIMIT = 25000
// Core refusals the owner can act on; their message is passed through.
const CONTROL_PATHS = ['queue/', 'stop', 'tasks/action', 'tasks/dispatch', 'tasks/abort']
const runsInput = z.looseObject({ runs: z.array(z.looseObject({ taskId: z.string() })) })

function planState(queue: Parsed<'GET /api/pipeline/queue'>['queue']): PlanState {
  if (!queue.running) return planSchema.parse({ state: 'idle' })
  if (queue.state === 'stopping') return planSchema.parse({ state: 'stopping' })
  if (queue.state === 'paused_owner') return planSchema.parse({ state: 'paused' })
  return planSchema.parse({ state: 'running' })
}

function matches(a: Assignment, b: Assignment) {
  return a.role === b.role && a.model === b.model && a.provider === b.provider && a.effort === b.effort
}

// Core's own words for a refused control action, when it sent a short plain message.
async function refusal(response: Response, failed: Map<string, string>, path: string) {
  const text = await response.text()
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    const message = 'Core sent an unreadable error (status ' + response.status + ').'
    reportRoute(failed, path, Error(message))
    throw new HostError(502, message)
  }
  const message = isRecord(raw) ? raw.error : undefined
  return typeof message === 'string' && message.length <= 300 ? message : undefined
}

export class Core {
  readonly origin: string
  readonly project: string
  private updating = false
  private failed = new Map<string, string>()
  private info?: { at: number; roles: Assignment[] }
  private providerRead?: { at: number; value: Providers }
  private providerRefresh?: Promise<void>
  private providerFault?: HostError
  private pending?: Promise<Snapshot>
  private compat = { at: Date.now(), incompatible: false }

  constructor(port: number, project: string) {
    if (!Number.isInteger(port) || port < 1 || port > 65535 || !project.trim())
      throw Error('Invalid Core target')
    this.origin = 'http://127.0.0.1:' + port
    this.project = project
  }

  private async api(
    path: string,
    cookie?: string,
    body?: unknown,
    method = body ? 'PUT' : 'GET',
    limit = 10000,
  ): Promise<unknown> {
    const response = await fetch(this.origin + '/api/pipeline/' + path, {
      method,
      headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      redirect: 'error',
      signal: AbortSignal.timeout(limit),
    }).catch(() => {
      throw new HostError(503, 'Core is unavailable.', 'core-unavailable')
    })
    if (!response.ok) {
      const refused = body && CONTROL_PATHS.some((p) => path.startsWith(p))
      const reason = refused ? await refusal(response, this.failed, path) : undefined
      if (!refused) await response.body?.cancel()
      if (path === 'escalations/resolve' && response.status === 409) throw new HostError(409, STALE)
      if (reason && [400, 404, 409].includes(response.status))
        throw new HostError(response.status === 409 ? 409 : 422, reason)
      if (response.status === 403) {
        throw new HostError(403, SIGN_IN_AGAIN)
      }
      if (path.startsWith('proofs') && response.status === 404)
        throw new HostError(404, 'Core has no such proof.')
      if (path.startsWith('proofs') && response.status === 400)
        throw new HostError(422, 'Core declined this request.')
      if (path === 'review/bulk/undo' && response.status in UNDO_ERRORS)
        throw new HostError(response.status, UNDO_ERRORS[response.status])
      if (body && response.status === 400 && path !== 'settings')
        throw new HostError(422, 'Core declined this request. Reopen the inbox.')
      if (body && response.status === 400)
        throw new HostError(422, 'Core declined this assignment. Check available models.')
      throw coreDown(response.status)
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
      throw new HostError(409, 'The connected project changed. Check the terminal.')
    return plan
  }

  private async readRoles() {
    if (this.info && Date.now() - this.info.at < 30000) return this.info.roles
    try {
      const roles = settings(validated('GET /api/pipeline/settings', await this.api(READ_SETTINGS)))
      this.info = { at: Date.now(), roles }
      reportRoute(this.failed, 'GET /api/pipeline/settings')
      return roles
    } catch (err) {
      rethrowContract(err)
      reportRoute(this.failed, 'GET /api/pipeline/settings', err)
      // nativ-allow-fallback: the owner chose a degraded dashboard over a blank one.
      this.info = { at: Date.now(), roles: [] }
      return []
    }
  }

  /**
   * The models owners may pick and whether the provider read worked, found nothing or failed.
   * Waits at most one second, and only while no result is known; undefined if it is still running.
   */
  async providers(): Promise<Providers | undefined> {
    this.throwProviderFault()
    const last = this.providerRead
    if (last && Date.now() - last.at < 30000) return last.value
    const refresh = this.startProviderRefresh()
    if (last) return last.value
    await waitUpTo(refresh, 1000)
    this.throwProviderFault()
    return this.providerRead?.value
  }

  private throwProviderFault() {
    if (!this.providerFault) return
    const fault = this.providerFault
    this.providerFault = undefined
    throw fault
  }

  private startProviderRefresh() {
    this.providerRefresh ??= this.refreshProviders().finally(() => {
      this.providerRefresh = undefined
    })
    return this.providerRefresh
  }

  // Never rejects: a contract error waits for the next snapshot, any other failure reads as failed.
  private async refreshProviders() {
    try {
      const raw = await this.api('providers', undefined, undefined, 'GET', PROVIDERS_LIMIT)
      const parsed = validated('GET /api/pipeline/providers', raw)
      const state = connected(parsed).length ? 'ok' : 'none'
      this.providerRead = { at: Date.now(), value: { models: catalog(parsed), state } }
      reportRoute(this.failed, 'GET /api/pipeline/providers')
    } catch (err) {
      if (err instanceof HostError && err.status === 502) {
        this.providerFault = err
        return
      }
      reportRoute(this.failed, 'GET /api/pipeline/providers', err)
      this.providerRead = { at: Date.now(), value: { models: [], state: 'failed' } }
    }
  }

  private async read(): Promise<Snapshot> {
    const [plan, activity, attention, escalations, changes, learnings, roles, queue, status] =
      await Promise.all([
        this.plan(),
        this.api('activity?windowMinutes=60&limit=300').then((raw) =>
          validated('GET /api/pipeline/activity', raw),
        ),
        this.api('attention').then((raw) => validated('GET /api/pipeline/attention', raw)),
        this.api('escalations?status=pending_review').then((raw) =>
          validated('GET /api/pipeline/escalations', raw),
        ),
        this.api('plan-changes?status=all').then((raw) =>
          validated('GET /api/pipeline/plan-changes', raw),
        ),
        this.api('learnings').then((raw) => validated('GET /api/pipeline/learnings', raw)),
        this.readRoles(),
        this.api('queue').then((raw) => validated('GET /api/pipeline/queue', raw)),
        this.api('status').then((raw) => validated('GET /api/pipeline/status', raw)),
      ])
    const extra = [
      ...styleItems(status.pipeline.styleDecisions),
      ...screenItems(await this.proofReads(plan)),
    ]
    return snapshotSchema.parse({
      ...projectData(plan),
      ...activityData(activity),
      requests: await this.decisions(attention, escalations, { plan, changes, learnings }, extra),
      history: decidedHistory(changes, learnings),
      roles,
      models: [],
      plan: planState(queue.queue),
      at: Date.now(),
    })
  }

  private async recheck(force: boolean) {
    if (!force && Date.now() - this.compat.at < 30000) return
    const found = await incompatibleCore(this.origin)
    this.compat.at = Date.now()
    if (found !== null) this.compat.incompatible = found
  }

  private refuseIncompatible() {
    if (!this.compat.incompatible) return
    throw new HostError(503, 'Core changed and is not compatible with this Studio.', 'core-incompatible')
  }

  private async checkedRead(): Promise<Snapshot> {
    await this.recheck(false)
    this.refuseIncompatible()
    try {
      return await this.read()
    } catch (err) {
      if (!failedValidation(err)) throw err
      await this.recheck(true)
      this.refuseIncompatible()
      throw err
    }
  }

  snapshot() {
    this.pending ??= this.checkedRead().finally(() => {
      this.pending = undefined
    })
    return this.pending
  }

  async change(cookie: string, payload: unknown, signedIn: () => boolean) {
    const parsed = changeSchema.safeParse(payload)
    if (!parsed.success) throw new HostError(400, 'Invalid assignment.')
    const { expected, next } = parsed.data
    if (this.updating) throw new HostError(409, 'A change is in progress. Check the current assignment.')
    this.updating = true
    try {
      const [roles, models] = await Promise.all([
        this.api(READ_SETTINGS).then((raw) => settings(validated('GET /api/pipeline/settings', raw))),
        this.api('providers', undefined, undefined, 'GET', PROVIDERS_LIMIT).then((raw) =>
          catalog(validated('GET /api/pipeline/providers', raw)),
        ),
      ])
      if (!roles.some((r) => matches(r, expected)) || next.role !== expected.role)
        throw new HostError(409, 'The assignment changed. Reopen the role to review it.')
      const selected = models.find((m) => m.provider === next.provider && m.id === next.model)
      if (!selected || (next.effort && !selected.efforts.includes(next.effort)))
        throw new HostError(422, 'Choose an available model and effort.')
      await this.plan()
      if (!(await this.human(cookie)) || !signedIn())
        throw new HostError(403, SIGN_IN_AGAIN)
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

  async proofs(taskId: unknown) {
    const id = segment(taskId, 'task')
    const raw = await this.api('proofs?task=' + encodeURIComponent(id))
    return proofView(validated('GET /api/pipeline/proofs', raw))
  }

  /** Streams one artifact; the content type comes from the file extension, never from Core. */
  async proofFile(cookie: string, query: URLSearchParams) {
    const { name, type } = fileName(query.get('file'))
    const params = new URLSearchParams({
      task: segment(query.get('task'), 'task'),
      attempt: segment(query.get('attempt'), 'attempt'),
      check: segment(query.get('check'), 'check'),
      file: name,
    })
    const response = await fetch(this.origin + '/api/pipeline/proofs/artifact?' + params, {
      headers: { Cookie: cookie },
      redirect: 'error',
      signal: AbortSignal.timeout(10000),
    })
    if (!response.ok || !response.body) {
      await response.body?.cancel()
      if (response.status === 404) throw new HostError(404, 'The artifact is gone.')
      if (response.status === 403) {
        throw new HostError(403, SIGN_IN_AGAIN)
      }
      throw coreDown(response.status)
    }
    return { body: Readable.fromWeb(response.body as NodeStream), type, length: response.headers.get('content-length') }
  }

  /** Owner-only detail read or write; a missing task, run or worktree becomes 404. */
  private async detail(
    cookie: string,
    signedIn: () => boolean,
    path: string,
    params: URLSearchParams,
    save?: unknown,
  ): Promise<unknown> {
    await this.owner(cookie, signedIn)
    const query = params.size ? '?' + params : ''
    const response = await fetch(this.origin + '/api/pipeline/' + path + query, {
      method: save ? 'PUT' : 'GET',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: save ? JSON.stringify(save) : undefined,
      redirect: 'error',
      signal: AbortSignal.timeout(10000),
    })
    if (!response.ok) {
      const code = await coreCode(response)
      if (MISSING_CODES.includes(code)) throw new HostError(404, 'Core has no such item.')
      if (response.status === 400) throw new HostError(422, 'Core declined this request.')
      if (response.status === 403) {
        throw new HostError(403, SIGN_IN_AGAIN)
      }
      throw coreDown(response.status)
    }
    const raw = await response.json().catch(() => null)
    if (!signedIn()) throw new HostError(401, signInAgain)
    return raw
  }

  async runs(cookie: string, query: URLSearchParams, signedIn: () => boolean) {
    const params = new URLSearchParams()
    if (query.get('task')) params.set('taskId', segment(query.get('task'), 'task'))
    if (query.get('active')) params.set('activeOnly', flag(query.get('active')))
    const raw = await this.detail(cookie, signedIn, 'tasks/runs', params)
    return validated('GET /api/pipeline/tasks/runs', raw)
  }

  async logs(cookie: string, query: URLSearchParams, signedIn: () => boolean) {
    const params = new URLSearchParams({ taskId: segment(query.get('task'), 'task') })
    if (query.get('tail')) params.set('tailLines', count(query.get('tail'), 'tail', 5000))
    const raw = await this.detail(cookie, signedIn, 'tasks/logs', params)
    return validated('GET /api/pipeline/tasks/logs', raw)
  }

  async runTranscript(cookie: string, query: URLSearchParams, signedIn: () => boolean) {
    const params = new URLSearchParams({ run: segment(query.get('run'), 'run') })
    const raw = await this.detail(cookie, signedIn, 'runs/transcript', params)
    return validated('GET /api/pipeline/runs/transcript', raw)
  }

  async laneTranscript(cookie: string, query: URLSearchParams, signedIn: () => boolean) {
    const params = new URLSearchParams({ id: segment(query.get('id'), 'lane') })
    if (query.get('after')) params.set('after', count(query.get('after'), 'cursor', 1e9))
    const kinds = query.get('kinds')
    if (kinds) {
      if (!kinds.split(',').every((kind) => KINDS.includes(kind))) throw new HostError(400, 'Invalid kinds.')
      params.set('kinds', kinds)
    }
    const raw = await this.detail(cookie, signedIn, 'transcripts/lane', params)
    return validated('GET /api/pipeline/transcripts/lane', raw)
  }

  async changes(cookie: string, query: URLSearchParams, signedIn: () => boolean) {
    const params = new URLSearchParams({ taskId: segment(query.get('task'), 'task') })
    if (query.get('full')) params.set('full', flag(query.get('full')))
    const raw = await this.detail(cookie, signedIn, 'tasks/changes', params)
    return validated('GET /api/pipeline/tasks/changes', raw)
  }

  async worktrees(cookie: string, signedIn: () => boolean) {
    const raw = await this.detail(cookie, signedIn, 'worktrees', new URLSearchParams())
    return validated('GET /api/pipeline/worktrees', raw)
  }

  async worktreeDiff(cookie: string, query: URLSearchParams, signedIn: () => boolean) {
    const task = query.get('task')
    const branch = query.get('branch')
    if (!task === !branch) throw new HostError(400, 'Send exactly one of task or branch.')
    const params = task
      ? new URLSearchParams({ taskId: segment(task, 'task') })
      : new URLSearchParams({ branch: branchName(branch) })
    const raw = await this.detail(cookie, signedIn, 'worktrees/diff', params)
    return validated('GET /api/pipeline/worktrees/diff', raw)
  }

  async scorecard(cookie: string, query: URLSearchParams, signedIn: () => boolean) {
    const params = new URLSearchParams({ id: segment(query.get('task'), 'task') })
    const raw = await this.detail(cookie, signedIn, 'scorecard/task', params)
    return validated('GET /api/pipeline/scorecard/task', raw)
  }

  /** The business report for one period, read-only; an unknown period or zone is refused here. */
  async report(cookie: string, query: URLSearchParams, signedIn: () => boolean) {
    const period = REPORT_PERIODS.find((p) => p === query.get('period'))
    if (!period) throw new HostError(400, 'Invalid period.')
    const params = new URLSearchParams({ period })
    const milestone = query.get('milestone')
    if (milestone) params.set('milestone', segment(milestone, 'milestone'))
    const zone = query.get('timeZone')
    if (zone && !TIME_ZONE.test(zone)) throw new HostError(400, 'Invalid time zone.')
    if (zone) params.set('timeZone', zone)
    const raw = await this.detail(cookie, signedIn, 'report', params)
    return validated('GET /api/pipeline/report', raw)
  }

  /** Asks Core to write a simpler explanation; the request stays open until that one is saved. */
  async requestExplanation(cookie: string, payload: unknown, signedIn: () => boolean) {
    const parsed = explanationInput.safeParse(payload)
    if (!parsed.success) throw new HostError(400, 'Invalid explanation request.')
    const { id, version } = parsed.data
    const { requests } = await this.inbox()
    const item = requests.find((r) => r.id === id)
    if (!item) throw new HostError(409, 'This request was already decided or changed.')
    if (version !== item.version) throw new HostError(409, STALE)
    await this.owner(cookie, signedIn)
    const body = { kind: explanationKind(item.source), id: requestRaw(id), again: true }
    const raw = await this.api('explanations/request', cookie, body, 'POST')
    const outcome = validated('POST /api/pipeline/explanations/request', raw)
    return { ok: true, status: outcome.status, id }
  }

  async home(cookie: string, signedIn: () => boolean) {
    const raw = await this.detail(cookie, signedIn, 'studio/home', new URLSearchParams())
    return validated('GET /api/pipeline/studio/home', raw)
  }

  async saveHome(cookie: string, payload: unknown, signedIn: () => boolean) {
    const parsed = homeInput.safeParse(payload)
    if (!parsed.success) throw new HostError(400, 'Invalid home layout.')
    const raw = await this.detail(cookie, signedIn, 'studio/home', new URLSearchParams(), parsed.data)
    return validated('PUT /api/pipeline/studio/home', raw)
  }

  private numericValues(parsed: { settings: Record<string, unknown> }) {
    const values: Record<string, number> = {}
    for (const { key } of PROJECT_SETTINGS) {
      const value = pick(parsed.settings, key)
      if (typeof value !== 'number') throw new HostError(503, 'Core returned an unexpected value.')
      values[key] = value
    }
    return { ok: true as const, values }
  }

  async projectSettings() {
    const raw = await this.api(READ_SETTINGS)
    return this.numericValues(validated('GET /api/pipeline/settings', raw))
  }

  async saveProjectSettings(cookie: string, payload: unknown, signedIn: () => boolean) {
    const parsed = valuesInput.safeParse(payload)
    if (!parsed.success) throw new HostError(400, 'Invalid settings.')
    const values: Record<string, number> = {}
    for (const [key, value] of Object.entries(parsed.data.values)) {
      const setting = projectSetting(key)
      if (!setting) throw new HostError(400, 'Unknown setting ' + key + '.')
      const problem = settingError(setting, value)
      if (problem) throw new HostError(400, problem)
      values[key] = value as number
    }
    if (!Object.keys(values).length) throw new HostError(400, 'Send at least one setting.')
    await this.owner(cookie, signedIn)
    const raw = await this.api('settings', cookie, { settings: nest(values) })
    return this.numericValues(validated('PUT /api/pipeline/settings', raw))
  }

  async decide(cookie: string, payload: unknown, signedIn: () => boolean) {
    const parsed = decisionSchema.safeParse(payload)
    if (!parsed.success) throw new HostError(400, 'Invalid decision.')
    const { task, criterion, result, note } = parsed.data
    const body = { task: segment(task, 'task'), criterion: segment(criterion, 'criterion'), result, note }
    if (!(await this.human(cookie)) || !signedIn())
      throw new HostError(403, SIGN_IN_AGAIN)
    const raw = await this.api('proofs/decide', cookie, body, 'POST')
    validated('POST /api/pipeline/proofs/decide', raw)
  }

  private async inbox() {
    const [plan, cards, escalations, changes, learnings] = await Promise.all([
      this.plan(),
      this.api('attention').then((raw) => validated('GET /api/pipeline/attention', raw)),
      this.api('escalations?status=pending_review').then((raw) =>
        validated('GET /api/pipeline/escalations', raw),
      ),
      this.api('plan-changes?status=all').then((raw) =>
        validated('GET /api/pipeline/plan-changes', raw),
      ),
      this.api('learnings').then((raw) => validated('GET /api/pipeline/learnings', raw)),
    ])
    const requests = await this.decisions(cards, escalations, { plan, changes, learnings })
    // Core's own stamp per request id; the browser only ever sees its fingerprint.
    const stamps = new Map<string, string>()
    for (const e of escalations.escalations) if (e.seen) stamps.set('review/' + e.id, e.seen)
    for (const c of changes.changes) if (c.seen) stamps.set('plan/' + c.id, c.seen)
    for (const l of learnings.learnings) if (l.seen) stamps.set('lesson/' + l.id, l.seen)
    return { plan, changes, requests, stamps }
  }

  private async owner(cookie: string, signedIn: () => boolean) {
    if (!(await this.human(cookie)) || !signedIn())
      throw new HostError(403, SIGN_IN_AGAIN)
  }

  /** Every request that needs the owner, once, each with its saved explanation. */
  private async decisions(...inputs: Parameters<typeof ownerRequests>): Promise<RequestCard[]> {
    const [, , inbox] = inputs
    const requests = ownerRequests(...inputs)
    const reads = await this.explanationReads(requests)
    const names = new Map(projectData(inbox.plan).tasks.map((t) => [t.id, t.outcomeTitle ?? null]))
    return decisionCards(requests, reads, names)
  }

  /** Each task that can have a screen, read once per snapshot; a failed read is kept as null, not thrown. */
  private async proofReads(plan: Parsed<'GET /api/pipeline/tasks'>): Promise<ProofRead[]> {
    return inTurns(reviewTaskIds(plan), SCREEN_READS, async (taskId) => {
      try {
        const proof = await this.proofs(taskId)
        reportRoute(this.failed, 'GET /api/pipeline/proofs')
        return { taskId, proof }
      } catch (err) {
        reportRoute(this.failed, 'GET /api/pipeline/proofs', err)
        return { taskId, proof: null }
      }
    })
  }

  /** One read per kind of request; a request Core answers without an explanation cannot be approved. */
  private async explanationReads(requests: RequestCard[]) {
    const groups = new Map<string, RequestCard[]>()
    for (const card of requests.filter(explainable)) {
      const kind = explanationKind(card.source)
      groups.set(kind, [...(groups.get(kind) ?? []), card])
    }
    const reads = new Map<string, ExplanationRead>()
    await Promise.all(
      [...groups].map(async ([kind, cards]) => {
        const query = new URLSearchParams({ kind, ids: cards.map((c) => requestRaw(c.id)).join(',') })
        const raw = await this.api('explanations?' + query)
        const reply = validated('GET /api/pipeline/explanations', raw)
        const byId = new Map(reply.explanations.map((item) => [item.id, item]))
        for (const card of cards) {
          reads.set(card.id, explanationRead(byId.get(requestRaw(card.id))))
        }
      }),
    )
    return reads
  }

  /** The current state of each task, read after a decision so the owner sees its effect. */
  private async taskStates(ids: string[]) {
    const { tasks } = projectData(await this.plan())
    return tasks
      .filter((t) => ids.includes(t.id))
      .map((t) => ({ id: t.id, state: STATES[t.status] }))
  }

  private pendingItem(requests: RequestCard[], id: string) {
    const item = requests.find((r) => r.id === id)
    if (!item) throw new HostError(409, 'This request was already decided or changed.')
    if (item.sensitive) throw new HostError(403, 'Review on this computer')
    return item
  }

  async decideRequest(cookie: string, payload: unknown, signedIn: () => boolean) {
    const parsed = decideInput.safeParse(payload)
    if (!parsed.success) throw new HostError(400, 'Invalid decision.')
    const { id, decision, note, version } = parsed.data
    const { prefix, raw } = splitId(id)
    const inbox = await this.inbox()
    const item = this.pendingItem(inbox.requests, id)
    if (version !== item.version)
      throw new HostError(409, STALE)
    await this.owner(cookie, signedIn)
    const seen = inbox.stamps.get(id) ?? null
    const message = await this.forwardDecision(cookie, prefix, raw, decision, note, seen)
    return { ok: true, message, tasks: await this.taskStates(item.tasks) }
  }

  private async forwardDecision(
    cookie: string,
    prefix: string,
    id: string,
    decision: 'approve' | 'reject',
    note: string | undefined,
    seen: string | null,
  ) {
    if (!seen) throw new HostError(409, STALE)
    if (prefix === 'review') {
      const body = { escalationId: id, decision, notes: note, seen }
      const raw = await this.api('escalations/resolve', cookie, body, 'POST')
      return validated('POST /api/pipeline/escalations/resolve', raw).message
    }
    const body = { id, decision, seen, note }
    if (prefix === 'plan') {
      const raw = await this.api('plan-changes/decide', cookie, body, 'POST')
      return validated('POST /api/pipeline/plan-changes/decide', raw).message
    }
    const raw = await this.api('learnings/decide', cookie, body, 'POST')
    return validated('POST /api/pipeline/learnings/decide', raw).message
  }

  async bulkReview(cookie: string, payload: unknown, signedIn: () => boolean) {
    const parsed = bulkInput.safeParse(payload)
    if (!parsed.success) throw new HostError(400, 'Invalid bulk request.')
    const parts = parsed.data.items.map((entry) => splitId(entry.id))
    const { requests, changes } = await this.inbox()
    const items = parsed.data.items.map((entry) => this.pendingItem(requests, entry.id))
    const proposed = new Map(changes.changes.map((c) => [String(c.id), c.change]))
    const lowRisk = items.every((item, index) => {
      const found = item.source === 'plan-change' ? proposed.get(parts[index].raw) : undefined
      const body = found === undefined ? undefined : record(found, 'plan change')
      return bulkEligible(item.source, item.sensitive, body)
    })
    if (!lowRisk) throw new HostError(422, 'Only low-risk lessons and plan changes can go together.')
    const changed = items.some((item, index) => item.version !== parsed.data.items[index].version)
    if (changed) throw new HostError(409, 'A request changed. Review the list again.')
    await this.owner(cookie, signedIn)
    const body = { ids: parts.map((p) => p.raw) }
    const raw = await this.api('review/bulk', cookie, body, 'POST')
    const outcome = validated('POST /api/pipeline/review/bulk', raw)
    const tasks = await this.taskStates(items.flatMap((item) => item.tasks))
    return {
      ok: true,
      batchId: outcome.batchId,
      approved: outcome.approved,
      skipped: outcome.skipped.map(({ id, reason }) => ({ id, reason })),
      undoUntil: outcome.undoUntil,
      tasks,
    }
  }

  async undoBulk(cookie: string, payload: unknown, signedIn: () => boolean) {
    const parsed = undoInput.safeParse(payload)
    if (!parsed.success) throw new HostError(400, 'Invalid batch.')
    const batchId = segment(parsed.data.batchId, 'batch')
    await this.owner(cookie, signedIn)
    const raw = await this.api('review/bulk/undo', cookie, { batchId }, 'POST')
    const outcome = validated('POST /api/pipeline/review/bulk/undo', raw)
    return {
      ok: true,
      reverted: outcome.reverted.filter((ref) => typeof ref === 'string'),
      failed: outcome.failed.length,
    }
  }

  /** Plan-wide actions only: the queue, never one run or transcript. */
  async controlPlan(cookie: string, payload: unknown, signedIn: () => boolean) {
    const parsed = planInput.safeParse(payload)
    if (!parsed.success) throw new HostError(400, 'Invalid plan action.')
    await this.owner(cookie, signedIn)
    const [path, body] = PLAN_ROUTES[parsed.data.action]
    const raw = await this.api(path, cookie, body, 'POST')
    const route = ('POST /api/pipeline/' + path) as 'POST /api/pipeline/queue/start'
    const outcome = validated(route, raw)
    return { ok: true, message: outcome.message ?? null, plan: planState(outcome.queue) }
  }

  /** Stop chat agents: Core's stop with no task, so queue runs are not named. */
  async stopAgents(cookie: string, signedIn: () => boolean) {
    await this.owner(cookie, signedIn)
    const raw = await this.api('stop', cookie, {}, 'POST')
    const outcome = validated('POST /api/pipeline/stop', raw)
    return { ok: true, active: outcome.active }
  }

  private async runnerOwns(taskId: string) {
    const raw = await this.api('tasks/runs?activeOnly=true&taskId=' + encodeURIComponent(taskId))
    const parsed = runsInput.safeParse(raw)
    if (!parsed.success)
      throw new HostError(502, 'Core sent an unexpected response for GET /api/pipeline/tasks/runs. Update nativ.')
    return parsed.data.runs.some((run) => run.taskId === taskId)
  }

  async controlTask(cookie: string, payload: unknown, signedIn: () => boolean) {
    const parsed = taskInput.safeParse(payload)
    if (!parsed.success) throw new HostError(400, 'Invalid task action.')
    const { action } = parsed.data
    const taskId = segment(parsed.data.taskId, 'task')
    await this.owner(cookie, signedIn)
    if (action === 'claim') {
      const raw = await this.api('tasks/action', cookie, { action: 'start', taskId }, 'POST')
      validated('POST /api/pipeline/tasks/action', raw)
      return { ok: true, message: null }
    }
    if (action === 'run') {
      const raw = await this.api('tasks/dispatch', cookie, { taskId }, 'POST')
      validated('POST /api/pipeline/tasks/dispatch', raw)
      return { ok: true, message: null }
    }
    if (await this.runnerOwns(taskId)) {
      const raw = await this.api('tasks/abort', cookie, { taskId }, 'POST')
      return { ok: true, message: validated('POST /api/pipeline/tasks/abort', raw).message }
    }
    const raw = await this.api('stop', cookie, { taskId }, 'POST')
    validated('POST /api/pipeline/stop', raw)
    return { ok: true, message: null }
  }
}
