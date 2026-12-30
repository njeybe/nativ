import { createHash } from 'node:crypto'
import { z } from 'zod'
import { STUDIO_API_SCHEMAS } from '../../src/modules/studio-api/index.ts'
import { HostError, SIGN_IN_AGAIN, signInAgain, validated, type Core } from './core.ts'
import {
  JOB_KINDS,
  JOB_LIMITS,
  jobView,
  neverReached,
  reportWriteFault,
  signedOutAfterWrite,
  startJob,
} from './jobs.ts'
import { checkedId, display, isRecord, projectData, text as textValue } from './project.ts'
import { slowRequest, type SlowRequest } from './slow-request.ts'

export type ActionInput = {
  core: Core
  cookie: string
  signed: () => boolean
  query: URLSearchParams
  payload: unknown
}

type Action = (input: ActionInput) => Promise<unknown>
type Route = keyof typeof STUDIO_API_SCHEMAS
type Failure = { texts?: Record<string, string>; fallback: string }
type CallOptions = { body?: unknown; query?: string; limit?: number; failure: Failure }
type Reply = { ok: boolean; status: number; raw: unknown }

// The browser sees this hash of an agent's id, never the id itself; projects.ts uses the same one.
export function agentRef(key: string) {
  return createHash('sha256').update(key).digest('hex').slice(0, 20)
}

const plainId = z
  .string()
  .regex(/^[\w.:@+-]{1,200}$/)
  .refine((id) => !id.includes('..'))
const agentRefText = z.string().regex(/^[a-f0-9]{20}$/)
const worktreeInput = z.strictObject({ action: z.enum(['merge', 'remove']), taskId: plainId })
const inboxInput = z.strictObject({ agent: agentRefText, text: z.string().trim().min(1).max(2000) })
const releaseInput = z.strictObject({ taskId: plainId, reason: z.string().max(300).optional() })
const evaluateInput = z.strictObject({ escalationId: plainId })
const triageConfigInput = z.strictObject({
  autoTriageEnabled: z.boolean(),
  riskThreshold: z.enum(['safe_contracts_only', 'all_non_destructive']).optional(),
})
const styleInput = z.strictObject({ rule: plainId, follow: z.string().min(1).max(200) })
const digestUndoInput = z.strictObject({ id: plainId })
const digestSeenInput = z.strictObject({
  ids: z.union([z.literal('all'), z.array(plainId).max(500)]),
})
const refreshInput = z.strictObject({ provider: plainId.optional() })
const emptyInput = z.strictObject({})
const jobQuery = z.strictObject({ kind: z.enum(JOB_KINDS), subject: plainId })

function parse<T extends z.ZodType>(schema: T, value: unknown, message: string): z.output<T> {
  const parsed = schema.safeParse(value)
  if (!parsed.success) throw new HostError(400, message)
  return parsed.data
}

// Keeps only the named fields, so no Core value passes through unfiltered.
function named<T extends object, K extends keyof T>(source: T, keys: readonly K[]): Pick<T, K> {
  return Object.fromEntries(keys.map((key) => [key, source[key]])) as Pick<T, K>
}

const READ: Failure = { fallback: 'Core could not answer this request.' }
const CORE_REASON_CODES = ['MERGE_REJECTED', 'REMOVE_REJECTED', 'WORKTREE_ACTION_FAILED']

function coreCode(raw: unknown) {
  return isRecord(raw) && typeof raw.code === 'string' ? raw.code : ''
}

// A write whose answer is lost may already have changed Core: it is unknown, never a failure.
const unknownWrite = () => new HostError(504, 'Core did not answer in time.', 'core-timeout')

const isWriteRoute = (route: Route) => !route.startsWith('GET ')

// fetch stops waiting for Core's headers after 300 seconds, so a longer limit goes over node:http.
const FETCH_HEADER_LIMIT_MS = 300000

// Reads the answer as slowRequest does: its status, and its body as JSON or null.
async function fetchRequest(input: SlowRequest): Promise<Reply> {
  const response = await fetch(input.url, {
    method: input.method,
    headers: input.headers,
    body: input.body,
    redirect: 'error',
    signal: input.signal,
  })
  const parsed = await response.json().then((raw: unknown) => ({ raw }), () => null)
  return { ok: response.ok, status: response.status, raw: parsed?.raw ?? null }
}

async function send(core: Core, route: Route, cookie: string, options: CallOptions): Promise<Reply> {
  const [method, full] = route.split(' ')
  const isWrite = isWriteRoute(route)
  const path = full.replace('/api/pipeline/', '') + (options.query ? '?' + options.query : '')
  const limit = options.limit ?? 10000
  const request: SlowRequest = {
    url: core.origin + '/api/pipeline/' + path,
    method,
    headers: { 'Content-Type': 'application/json', Cookie: cookie },
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
    signal: AbortSignal.timeout(limit),
  }
  const transport = limit > FETCH_HEADER_LIMIT_MS ? slowRequest : fetchRequest
  const reply = await transport(request).catch((err: unknown) => {
    if (isWrite && !neverReached(err)) {
      reportWriteFault(route, err)
      throw unknownWrite()
    }
    if (err instanceof Error && err.name === 'TimeoutError') throw unknownWrite()
    throw new HostError(503, 'Core is unavailable.', 'core-unavailable')
  })
  if (reply.raw === null && isWrite && reply.ok) throw unknownWrite()
  return reply
}

// Core's own 5xx codes, each with its fixed text; only a 5xx without a known code is unavailable.
const NAMED_FAILURES: Record<string, string> = {
  BENCHMARK_FAILED: 'The benchmark run failed. Check the terminal.',
  DIGEST_UNREADABLE: 'Core could not read the review digest.',
  PLAN_UNREADABLE: 'Core could not read the master plan.',
  CREDENTIAL_STORE_UNAVAILABLE: 'Core cannot reach the system credential store on this computer.',
}

function failureText(failure: Failure, code: string) {
  if (failure.texts && Object.hasOwn(failure.texts, code)) return failure.texts[code]
  return Object.hasOwn(NAMED_FAILURES, code) ? NAMED_FAILURES[code] : undefined
}

// A refusal names Core's reason, the action's fixed text, or the fallback; never a guess.
function refusal(reply: Reply, failure: Failure) {
  if (reply.status === 403) return new HostError(403, SIGN_IN_AGAIN)
  const code = coreCode(reply.raw)
  const reason = isRecord(reply.raw) && typeof reply.raw.error === 'string' ? reply.raw.error : ''
  if (CORE_REASON_CODES.includes(code) && reason) return new HostError(422, reason.slice(0, 300))
  const text = failureText(failure, code)
  if (text) return new HostError(422, text)
  if (reply.status >= 500) return new HostError(503, 'Core is unavailable.', 'core-unavailable')
  return new HostError(422, failure.fallback)
}

// A session that ends during a write answers by what Core did; reads keep their refusal and sign-in answers.
async function call<R extends Route>(
  input: ActionInput,
  route: R,
  options: CallOptions,
): Promise<z.infer<(typeof STUDIO_API_SCHEMAS)[R]>> {
  const reply = await send(input.core, route, input.cookie, options)
  if (isWriteRoute(route) && !input.signed()) throw signedOutAfterWrite(reply.ok)
  if (!reply.ok) throw refusal(reply, options.failure)
  if (!input.signed()) throw new HostError(401, signInAgain)
  return validated(route, reply.raw)
}

// Right before a write: the browser session still exists and the Core owner is still signed in.
async function ready(input: ActionInput) {
  if (!input.signed()) throw new HostError(401, signInAgain)
  if (!(await input.core.human(input.cookie))) throw new HostError(403, SIGN_IN_AGAIN)
  if (!input.signed()) throw new HostError(401, signInAgain)
}

const NOT_LIVE = 'This agent is no longer running. Reopen Agents.'

// Maps a hashed agent id back to Core's key; an id that is not live is refused.
async function liveKey(input: ActionInput, ref: string) {
  const { agents } = await call(input, 'GET /api/pipeline/agents', { failure: READ })
  const found = agents.find((card) => agentRef(card.key) === ref)
  if (!found) throw new HostError(409, NOT_LIVE)
  return found.key
}

const messageView = (message: z.infer<(typeof STUDIO_API_SCHEMAS)['POST /api/pipeline/inbox']>['message']) =>
  named(message, ['id', 'at', 'text', 'deliveredAt', 'deliveredStep', 'via'])

const digestView = (entry: z.infer<(typeof STUDIO_API_SCHEMAS)['GET /api/pipeline/digest']>['entries'][number]) => ({
  ...named(entry, ['id', 'at', 'kind', 'ref', 'taskId', 'summary', 'decision', 'reason', 'note', 'seenAt']),
  // The undo's before value is never sent: it can hold contract text.
  undo: named(entry.undo, ['status', 'restores', 'undoneAt']),
})

const providerView = (p: z.infer<(typeof STUDIO_API_SCHEMAS)['POST /api/pipeline/providers/refresh']>['providers'][number]) => ({
  ...named(p, ['id', 'label', 'state', 'fetchedAt', 'keySource']),
  models: p.models.map((m) => named(m, ['id', 'label', 'efforts', 'tier', 'locked'])),
})

function benchmarksSummaryView(reply: z.infer<(typeof STUDIO_API_SCHEMAS)['GET /api/pipeline/benchmarks/summary']>) {
  return {
    ok: true,
    measures: reply.measures.map((measure) =>
      named(measure, ['id', 'value', 'target', 'last', 'verdict', 'checked', 'needed']),
    ),
    rows: reply.rows.map((row) => named(row, ['label', 'passed', 'total', 'rate', 'medianWallMs'])),
    notRecorded: reply.notRecorded,
    trend: reply.trend.map((point) => named(point, ['milestoneId', 'rate'])),
    suggestion: reply.suggestion,
  }
}

const WORKTREE = 'POST /api/pipeline/worktrees/action'
const WORKTREE_FAILURE: Failure = {
  texts: { WORKTREE_NOT_FOUND: 'This worktree is gone. Reopen Worktrees.' },
  fallback: 'Core declined this worktree action.',
}

async function worktreeAction(input: ActionInput) {
  const { action, taskId } = parse(worktreeInput, input.payload, 'Invalid worktree action.')
  await ready(input)
  const body = { action, taskId }
  if (action === 'remove') {
    const reply = await call(input, WORKTREE, { body, failure: WORKTREE_FAILURE })
    return { ok: true, message: reply.message }
  }
  const job = startJob('merge', taskId, async () => {
    const reply = await call(input, WORKTREE, {
      body,
      failure: WORKTREE_FAILURE,
      limit: JOB_LIMITS.merge,
    })
    return { message: reply.message }
  })
  return { ok: true, job }
}

const INBOX_FAILURE: Failure = {
  texts: { VALIDATION_ERROR: 'Core refused this message. Check its length.' },
  fallback: 'Core declined this message.',
}

async function sendInbox(input: ActionInput) {
  const { agent, text } = parse(inboxInput, input.payload, 'Invalid message.')
  await ready(input)
  const key = await liveKey(input, agent)
  const reply = await call(input, 'POST /api/pipeline/inbox', {
    body: { agent: key, text },
    failure: INBOX_FAILURE,
  })
  return { ok: true, message: messageView(reply.message) }
}

async function readInbox(input: ActionInput) {
  const ref = parse(agentRefText, input.query.get('agent'), 'Invalid agent.')
  const key = await liveKey(input, ref)
  const query = 'agent=' + encodeURIComponent(key)
  const reply = await call(input, 'GET /api/pipeline/inbox', { query, failure: READ })
  return { ok: true, messages: reply.messages.map(messageView), agentStep: reply.agentStep }
}

async function readAgents(input: ActionInput) {
  const reply = await call(input, 'GET /api/pipeline/agents', { failure: READ })
  const agents = reply.agents.map((card) => ({
    ...named(card, ['role', 'taskId', 'runId', 'provider', 'model', 'effort', 'state', 'step', 'doing']),
    key: agentRef(card.key),
    stats: named(card.stats, ['tasks', 'firstTryRate', 'costUsd', 'runs']),
  }))
  return { ok: true, agents, notRecorded: reply.notRecorded }
}

async function readRisk(input: ActionInput) {
  const risk = await call(input, 'GET /api/pipeline/risk', { failure: READ })
  return {
    ...named(risk, ['version', 'ids', 'base', 'note', 'generatedAt']),
    tasks: risk.tasks.map((task) => named(task, ['id', 'title', 'status'])),
    summary: named(risk.summary, ['high', 'medium', 'low']),
    files: risk.files.map((file) => ({
      ...named(file, ['path', 'score', 'level', 'tasks', 'added', 'removed']),
      reasons: file.reasons.map(riskReasonText),
    })),
  }
}

// The team's words for a risk reason, filtered like every other text; a reason with no text is refused.
function riskReasonText(reason: unknown) {
  const raw = isRecord(reason) ? reason.text : undefined
  return display(textValue(raw, 'risk reason'), 'The team has not written this in plain words yet.')
}

async function readDigest(input: ActionInput) {
  const reply = await call(input, 'GET /api/pipeline/digest', { failure: READ })
  return { ok: true, entries: reply.entries.map(digestView), unread: reply.unread }
}

async function undoDigest(input: ActionInput) {
  const { id } = parse(digestUndoInput, input.payload, 'Invalid digest entry.')
  await ready(input)
  const reply = await call(input, 'POST /api/pipeline/digest/undo', {
    body: { id },
    failure: { fallback: 'Core could not undo this entry.' },
  })
  return { ok: true, message: reply.message, entry: digestView(reply.entry) }
}

async function seenDigest(input: ActionInput) {
  const { ids } = parse(digestSeenInput, input.payload, 'Invalid digest request.')
  await ready(input)
  const reply = await call(input, 'POST /api/pipeline/digest/seen', {
    body: { ids },
    failure: { fallback: 'Core could not mark these entries.' },
  })
  return { ok: true, marked: reply.marked }
}

async function readStatus(input: ActionInput) {
  const reply = await call(input, 'GET /api/pipeline/status', { failure: READ })
  const styleDecisions = reply.pipeline.styleDecisions.map((decision) =>
    named(decision, ['rule', 'title', 'count', 'files', 'command']),
  )
  return { ok: true, styleDecisions }
}

async function decideStyle(input: ActionInput) {
  const { rule, follow } = parse(styleInput, input.payload, 'Invalid style decision.')
  await ready(input)
  const reply = await call(input, 'POST /api/pipeline/style/decide', {
    body: { rule, follow },
    failure: { fallback: 'Core refused this style decision.' },
  })
  return { ok: true, message: reply.message }
}

async function releaseTask(input: ActionInput) {
  const body = parse(releaseInput, input.payload, 'Invalid release.')
  await ready(input)
  const reply = await call(input, 'POST /api/pipeline/tasks/release', {
    body,
    failure: { fallback: 'Core refused this release.' },
  })
  return { ok: true, message: reply.message, change: named(reply.change, ['id', 'status', 'taskId']) }
}

const TRIAGE_FAILURE: Failure = { fallback: 'Core could not triage this escalation.' }

async function evaluateTriage(input: ActionInput) {
  const { escalationId } = parse(evaluateInput, input.payload, 'Invalid escalation.')
  await ready(input)
  const job = startJob('triage', escalationId, async () => {
    const reply = await call(input, 'POST /api/pipeline/triage/evaluate', {
      body: { escalationId },
      failure: TRIAGE_FAILURE,
      limit: JOB_LIMITS.triage,
    })
    return named(reply, [
      'escalationId', 'provider', 'model', 'source', 'latencyMs', 'classification', 'reasoning',
      'autoPatchApplied',
    ])
  })
  return { ok: true, job }
}

// The escalations that wait for a triage run; one that already needs the person is marked so.
async function waitingEscalations(input: ActionInput) {
  const pending = await call(input, 'GET /api/pipeline/escalations', {
    query: 'status=pending_review',
    failure: READ,
  })
  const plan = await call(input, 'GET /api/pipeline/tasks', { failure: READ })
  const names = new Map(projectData(plan).tasks.map((task) => [task.id, task.outcomeTitle]))
  return pending.escalations
    .filter((item) => !item.humanDecision)
    .map((item) => ({
      id: checkedId(item.id, 'escalation id'),
      summary: display(item.summary ?? '', 'The team has not written this in plain words yet.'),
      taskName: names.get(item.taskId) ?? null,
      needsPerson: needsPerson(item),
    }))
}

type NeedsPersonInput = {
  type: string
  classification?: string | null
  triage?: { classification?: string | null } | null
}

// The same rule Needs you uses: a human-decision classification or a missing credential.
function needsPerson(item: NeedsPersonInput) {
  const classification = item.triage?.classification ?? item.classification
  return classification === 'REQUIRE_HUMAN_DECISION' || item.type === 'missing_credential'
}

async function readTriageStatus(input: ActionInput) {
  const reply = await call(input, 'GET /api/pipeline/triage/status', { failure: READ })
  const waiting = await waitingEscalations(input)
  return {
    ok: true,
    ...named(reply, ['provider', 'model', 'autoTriageEnabled', 'riskThreshold', 'hasApiKey']),
    stats: named(reply.stats, ['totalEvaluated', 'autoResolved', 'escalatedToHuman']),
    waiting,
  }
}

async function configTriage(input: ActionInput) {
  const body = parse(triageConfigInput, input.payload, 'Invalid triage settings.')
  await ready(input)
  const reply = await call(input, 'POST /api/pipeline/triage/config', {
    body,
    failure: { fallback: 'Core refused these triage settings.' },
  })
  return { ok: true, config: named(reply.config, ['autoTriageEnabled', 'riskThreshold', 'model']) }
}

async function readUsage(input: ActionInput) {
  const reply = await call(input, 'GET /api/pipeline/usage', { failure: READ })
  return {
    ok: true,
    usage: named(reply.usage, ['windowStart', 'freshTokens', 'observedLimit', 'share', 'basis', 'lastHitAt']),
    resetsAt: reply.resetsAt,
  }
}

const USAGE_COUNTS = ['inputTokens', 'outputTokens', 'estimateUsd', 'unpricedRecords', 'records'] as const
const usageBreakdownQuery = z.strictObject({
  period: z.enum(['this-week', 'last-week', 'last-30-days']),
  timeZone: z.string().regex(/^[A-Za-z0-9_+/-]{1,64}$/).nullish(),
})

// Named fields only: each row keeps the day, model or role name as Core recorded it.
async function readUsageBreakdown(input: ActionInput) {
  const query = parse(
    usageBreakdownQuery,
    { period: input.query.get('period'), timeZone: input.query.get('timeZone') },
    'Invalid usage period.',
  )
  const params = new URLSearchParams({ period: query.period })
  if (query.timeZone) params.set('timeZone', query.timeZone)
  const { breakdown } = await call(input, 'GET /api/pipeline/usage/breakdown', {
    query: params.toString(),
    failure: READ,
  })
  return {
    ok: true,
    breakdown: {
      period: breakdown.period,
      from: breakdown.from,
      to: breakdown.to,
      total: named(breakdown.total, USAGE_COUNTS),
      days: breakdown.days.map((row) => named(row, ['day', ...USAGE_COUNTS])),
      models: breakdown.models.map((row) => named(row, ['model', ...USAGE_COUNTS])),
      roles: breakdown.roles.map((row) => named(row, ['role', ...USAGE_COUNTS])),
    },
  }
}

async function readHomeStats(input: ActionInput) {
  const reply = await call(input, 'GET /api/pipeline/studio/home/stats', { failure: READ })
  const { spend, mix } = reply
  return {
    ok: true,
    spend: {
      weekUsd: spend.weekUsd,
      highestDay: spend.highestDay && named(spend.highestDay, ['day', 'usd']),
      unpricedEvents: spend.unpricedEvents,
      days: spend.days.map((day) => named(day, ['day', 'usd'])),
    },
    mix: {
      since: mix.since,
      notRecorded: mix.notRecorded,
      providers: mix.providers.map((p) => named(p, ['provider', 'steps', 'share'])),
    },
  }
}

async function readTelemetry(input: ActionInput) {
  const { summary, taskBreakdowns } = await call(input, 'GET /api/pipeline/telemetry/detailed', {
    failure: READ,
  })
  return {
    ok: true,
    summary: {
      ...named(summary, ['projectName', 'tasksTracked', 'totalTasksCompleted', 'totalDurationMs']),
      circuitBreakerTrips: summary.circuitBreakerTrips,
      estimated: named(summary.estimated, ['totalTokens', 'costUsd']),
      actual: named(summary.actual, [
        'turns', 'inputTokens', 'outputTokens', 'cacheReadTokens', 'cacheCreationTokens',
        'thinkingTokens', 'spendUsd', 'unpricedRuns', 'cacheHitRate', 'cacheSavingsUsd',
      ]),
      verification: named(summary.verification, ['passRate', 'runs', 'passed']),
    },
    taskBreakdowns: taskBreakdowns.map((item) => named(item, ['taskId'])),
  }
}

async function readBenchmarks(input: ActionInput) {
  const reply = await call(input, 'GET /api/pipeline/benchmarks', { failure: READ })
  return { ok: true, report: reply.report && named(reply.report, ['version', 'timestamp']) }
}

async function readBenchmarkSummary(input: ActionInput) {
  const reply = await call(input, 'GET /api/pipeline/benchmarks/summary', { failure: READ })
  return benchmarksSummaryView(reply)
}

const SUMMARY_UNREAD = 'Core ran the benchmarks, but the summary could not be read. Reopen Benchmarks to read it.'

// Once Core accepts the run the job is done; a summary that cannot be read now is named, and read again later.
async function runSummary(input: ActionInput) {
  try {
    const summary = await call(input, 'GET /api/pipeline/benchmarks/summary', { failure: READ })
    return benchmarksSummaryView(summary)
  } catch {
    return { ok: true, summaryUnread: true, note: SUMMARY_UNREAD }
  }
}

async function runBenchmarks(input: ActionInput) {
  parse(emptyInput, input.payload, 'Invalid benchmark request.')
  await ready(input)
  const job = startJob('benchmarks', 'project', async () => {
    const failure = { fallback: 'Core could not run the benchmarks.' }
    await call(input, 'POST /api/pipeline/benchmarks/run', { body: {}, failure, limit: JOB_LIMITS.benchmarks })
    return runSummary(input)
  })
  return { ok: true, job }
}

async function refreshProviders(input: ActionInput) {
  const body = parse(refreshInput, input.payload, 'Invalid provider.')
  await ready(input)
  const job = startJob('refresh', body.provider ?? 'all', async () => {
    const reply = await call(input, 'POST /api/pipeline/providers/refresh', {
      body,
      failure: { fallback: 'Core could not refresh the providers.' },
      limit: JOB_LIMITS.refresh,
    })
    return { providers: reply.providers.map(providerView) }
  })
  return { ok: true, job }
}

async function readJob(input: ActionInput) {
  const query = { kind: input.query.get('kind'), subject: input.query.get('subject') }
  const { kind, subject } = parse(jobQuery, query, 'Invalid job.')
  return { ok: true, job: jobView(kind, subject) }
}

// Every owner route this module answers; the host refuses any other path with 404.
export const ACTIONS: Record<string, Action> = {
  'GET /api/agents': readAgents,
  'GET /api/inbox': readInbox,
  'POST /api/inbox': sendInbox,
  'GET /api/risk': readRisk,
  'GET /api/digest': readDigest,
  'POST /api/digest/undo': undoDigest,
  'POST /api/digest/seen': seenDigest,
  'GET /api/status': readStatus,
  'POST /api/style/decide': decideStyle,
  'POST /api/tasks/release': releaseTask,
  'POST /api/triage/evaluate': evaluateTriage,
  'GET /api/triage/status': readTriageStatus,
  'POST /api/triage/config': configTriage,
  'GET /api/usage': readUsage,
  'GET /api/usage/breakdown': readUsageBreakdown,
  'GET /api/studio/home/stats': readHomeStats,
  'GET /api/telemetry/detailed': readTelemetry,
  'GET /api/benchmarks': readBenchmarks,
  'GET /api/benchmarks/summary': readBenchmarkSummary,
  'POST /api/benchmarks/run': runBenchmarks,
  'POST /api/worktrees/action': worktreeAction,
  'POST /api/providers/refresh': refreshProviders,
  'GET /api/jobs': readJob,
}
