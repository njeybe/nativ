import type { z } from 'zod'
import { createHash } from 'node:crypto'
import type {
  activityResponse,
  attentionResponse,
  escalationsResponse,
  learningsResponse,
  planChangesResponse,
  tasksResponse,
} from '../../src/modules/studio-api/index.ts'
import {
  explanationSchema,
  type DecidedItem,
  type Entry,
  type Explanation,
  type Lane,
  type PastRun,
  type Proof,
  type ProofCriterion,
  type RequestCard,
  type Verdict,
  type Work,
} from '../src/live/contract.ts'

type Plan = z.infer<typeof tasksResponse>
type Cards = z.infer<typeof attentionResponse>
type Feed = z.infer<typeof activityResponse>
type Escalations = z.infer<typeof escalationsResponse>
type PlanChanges = z.infer<typeof planChangesResponse>
type Learnings = z.infer<typeof learningsResponse>
type Loose = Record<string, unknown>

const ID_PATTERN = /^[\w./:@+-]+$/
const MODEL_PATTERN = /^[\w./:@+\[\]-]+$/
const states = {
  pending: 'Queued',
  in_progress: 'Running',
  completed: 'Done',
  blocked: 'Blocked',
  dropped: 'Dropped',
} as const

function reject(what: string): never {
  throw Error('Core sent an unexpected ' + what)
}

export function isRecord(value: unknown): value is Loose {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function record(value: unknown, what: string): Loose {
  if (isRecord(value)) return value
  return reject(what)
}

export function list(value: unknown, what: string): unknown[] {
  if (Array.isArray(value)) return value
  return reject(what)
}

export function text(value: unknown, what: string): string {
  if (typeof value === 'string') return value
  return reject(what)
}

// Identifiers and model ids reach the browser, so only plain characters and a bounded length pass.
export function checkedValue(value: unknown, pattern: RegExp, what: string): string {
  const found = text(value, what)
  if (found.length < 1 || found.length > 200 || !pattern.test(found)) reject(what)
  return found
}

export function checkedId(value: unknown, what: string): string {
  return checkedValue(value, ID_PATTERN, what)
}

export function checkedModel(value: unknown, what: string): string {
  return checkedValue(value, MODEL_PATTERN, what)
}

function optionalId(value: unknown, what: string): string | null {
  if (value === null || value === undefined) return null
  return checkedId(value, what)
}

function optionalText(value: unknown, what: string): string | null {
  if (value === null || value === undefined) return null
  return text(value, what)
}

function idList(value: unknown, what: string): string[] {
  if (value === undefined) return []
  return list(value, what).map((item) => checkedId(item, what))
}

function recorded(value: unknown, what: string) {
  const model = optionalText(value, what)
  return model ? display(model, '') || null : null
}

function moment(value: unknown, what: string): number {
  const time = Date.parse(text(value, what))
  if (Number.isFinite(time)) return time
  return reject(what)
}

function taskStatus(value: unknown): keyof typeof states {
  const found = text(value, 'task status')
  if (found in states) return found as keyof typeof states
  return reject('task status')
}

// An outcome written by the team; a missing one stays null and is never replaced by a technical name.
function plainOutcome(value: string | undefined): string | null {
  if (value === undefined) return null
  return display(value, '') || null
}

// A finish date the team gave, kept as written; anything that is not a real calendar day becomes null.
function plainDate(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const day = value.trim().slice(0, 10)
  const time = Date.parse(day)
  if (!Number.isFinite(time)) return null
  return new Date(time).toISOString().slice(0, 10) === day ? day : null
}

// A review entry in the acceptance map marks a criterion that a person must judge.
function hasReviewCriterion(raw: Loose): boolean {
  const map = isRecord(raw.acceptanceMap) ? raw.acceptanceMap : {}
  const criteria = isRecord(map.criteria) ? map.criteria : {}
  return Object.values(criteria).some((entry) => isRecord(entry) && entry.review !== undefined)
}

function readTask(raw: Plan['milestones'][number]['tasks'][number]) {
  const breaker = raw.circuitBreaker
  return {
    id: checkedId(raw.id, 'task id'),
    review: hasReviewCriterion(raw),
    title: raw.title,
    role: optionalId(raw.assignedSubagent, 'task role'),
    status: taskStatus(raw.status),
    notes: optionalText(raw.notes, 'task notes'),
    planned: recorded(raw.recommendedModel, 'task model'),
    verify: optionalText(raw.verificationCommand, 'task check command'),
    dependencies: idList(raw.dependencies, 'task dependencies'),
    isAvailable: raw.isAvailable,
    tripped: isRecord(breaker) && breaker.tripped === true,
    outcomeTitle: plainOutcome(raw.outcome?.title),
    outcomeResult: plainOutcome(raw.outcome?.result),
    outcomeProblem: plainOutcome(raw.outcome?.problem),
    outcomeExpectedAt: plainDate(raw.outcome?.expectedAt),
  }
}

// A milestone may carry an outcome the team dated; Core's schema does not declare it, so it is read loosely.
function milestoneExpectedAt(raw: Plan['milestones'][number]): string | null {
  if (!isRecord(raw.outcome)) return null
  return plainDate(raw.outcome.expectedAt)
}

function readPlan(plan: Plan) {
  return {
    activeMilestoneId: optionalId(plan.activeMilestoneId, 'milestone id'),
    milestones: plan.milestones.map((m) => ({
      id: checkedId(m.id, 'milestone id'),
      name: m.name,
      completed: text(m.status, 'milestone status') === 'completed',
      archived: !!m.archived,
      outcomeName: plainOutcome(m.outcomeName),
      outcomeExpectedAt: milestoneExpectedAt(m),
      tasks: m.tasks.map(readTask),
    })),
  }
}

/** Tasks of open milestones whose acceptance map holds a review criterion: only these can have a screen. */
export function reviewTaskIds(plan: Plan): string[] {
  return readPlan(plan)
    .milestones.filter((m) => !m.completed && !m.archived)
    .flatMap((m) => m.tasks.filter((t) => t.review).map((t) => t.id))
}

/** The project name from a parsed tasks response. A missing name stops the host. */
export function projectName(plan: Plan): string {
  if (plan.projectName) return plan.projectName
  return reject('project name')
}

// Only these short display fields can contain project text. Never pass through a Core object.
export function display(text: string, fallback: string) {
  const value = text
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  if (
    /(:\/\/|bearer\s|-----begin|(?:token|password|secret|api[ _-]?key)\s*[:=]|[A-Za-z0-9_~-]{36,})/i.test(
      value,
    )
  )
    return fallback
  return value.slice(0, 400) || fallback
}

const EXPLANATION_FIELDS = Object.keys(explanationSchema.shape) as (keyof Explanation)[]

/** The saved explanation as the browser may show it; a field withheld by display rules makes it unusable. */
export function plainExplanation(raw: Loose): Explanation | null {
  const fields = Object.fromEntries(
    EXPLANATION_FIELDS.map((key) => [key, display(text(raw[key], 'explanation ' + key), '')]),
  )
  const parsed = explanationSchema.safeParse(fields)
  return parsed.success ? parsed.data : null
}

export function projectData(plan: Plan) {
  const name = projectName(plan)
  const { activeMilestoneId, milestones: read } = readPlan(plan)
  const finished = new Set(
    read.flatMap((m) => m.tasks.filter((t) => t.status === 'completed').map((t) => t.id)),
  )
  const tasks: Work[] = read.flatMap((m) =>
    m.tasks.map((t) => ({
      id: t.id,
      title: display(t.title, t.id),
      role: t.role ?? 'worker',
      milestone: m.id,
      status: states[t.status],
      planned: t.planned,
      verify: t.verify === null ? null : display(t.verify, '') || null,
      outcomeTitle: t.outcomeTitle,
      outcomeResult: t.outcomeResult,
      outcomeProblem: t.outcomeProblem,
      outcomeExpectedAt: t.outcomeExpectedAt,
      waiting:
        t.status === 'pending' && t.isAvailable === false
          ? t.dependencies.filter((id) => !finished.has(id))
          : [],
      reason:
        t.status === 'blocked'
          ? display(
              t.notes ?? '',
              t.tripped
                ? 'Verification stopped after repeated failures.'
                : 'Open the task on this computer for the reason.',
            )
          : null,
    })),
  )
  const milestones = read.map((m) => ({
    id: m.id,
    name: display(m.name, m.id),
    completed: m.completed,
    archived: m.archived,
    outcomeName: m.outcomeName,
    outcomeExpectedAt: m.outcomeExpectedAt,
  }))
  const active =
    milestones.find((m) => m.id === activeMilestoneId) ??
    milestones.find((m) => !m.completed) ??
    milestones.at(-1)
  return { project: display(name, 'Project'), active: active?.id ?? null, milestones, tasks }
}

type RawEvent = {
  at: number
  kind: string
  lane: { id: string; role: string | null }
  taskId: string | null
  data: Loose
}

function taskRef(value: { id: string } | null | undefined): string | null {
  if (!value) return null
  return checkedId(value.id, 'task id')
}

function readLane(lane: Feed['lanes'][number]) {
  return {
    id: lane.id,
    kind: lane.kind,
    status: lane.status,
    role: optionalId(lane.role, 'lane role'),
    model: recorded(lane.model, 'lane model'),
    effort: optionalId(lane.effort, 'lane effort'),
    startedAt: moment(lane.startedAt, 'lane time'),
    lastAt: moment(lane.lastAt, 'lane time'),
    taskId: taskRef(lane.task),
  }
}

function readEvent(event: Feed['events'][number]): RawEvent {
  return {
    at: moment(event.at, 'event time'),
    kind: event.kind,
    lane: { id: event.lane.id, role: optionalId(event.lane.role, 'lane role') },
    taskId: taskRef(event.task),
    data: event.data,
  }
}

function eventInfo({ kind, data }: RawEvent): [string, Entry['state']] | undefined {
  switch (kind) {
    case 'verify':
      return data.pass ? ['Checks passed', 'Done'] : ['Check failed', 'Blocked']
    case 'task':
      if (data.action === 'start') return ['Task started', 'Running']
      if (data.action === 'complete') return ['Task completed', 'Done']
      if (data.action === 'block') return ['Task blocked', 'Blocked']
      if (data.action === 'escalate') return ['Escalated for review', 'Blocked']
      if (data.action === 'reclaim') return ['Returned to queue', 'Queued']
      break
    case 'run':
      if (data.status === 'completed') return ['Run finished', 'Done']
      if (data.status === 'failed' || data.status === 'aborted') return ['Run stopped', 'Blocked']
      if (data.status === 'verifying') return ['Checking work', 'Running']
      if (data.status === 'running') return ['Run started', 'Running']
      break
    case 'agent':
      return data.phase === 'stop' ? ['Agent stopped', 'Done'] : ['Agent started', 'Running']
    case 'attempt':
      if (data.phase === 'start') return ['Attempt started', 'Running']
      break
    case 'limit':
      return ['Waiting for capacity', 'Queued']
    case 'decision':
      if (data.action === 'decide') return ['Decision recorded', 'Done']
      break
    case 'queue':
      if (data.action === 'retry') return ['Retrying', 'Running']
      break
  }
}

const runResults: Record<string, PastRun['result']> = { completed: 'Completed', aborted: 'Aborted' }

function pastRole(lane: ReturnType<typeof readLane>): string | null {
  if (lane.role && lane.role !== 'main') return lane.role
  return lane.kind === 'main' ? 'pm' : null
}

// A stop alone proves nothing, so only a recorded run status names a result.
function pastRuns(feed: ReturnType<typeof readActivity>): PastRun[] {
  const statuses = new Map<string, string>()
  for (const event of feed.events) {
    if (event.kind === 'run' && typeof event.data.status === 'string')
      statuses.set(event.lane.id, event.data.status)
  }
  return feed.lanes
    .filter((l) => l.kind !== 'cli' && l.status === 'stopped')
    .map((l) => ({
      id: createHash('sha256').update(l.id).digest('hex').slice(0, 20),
      role: pastRole(l),
      task: l.taskId,
      model: l.model,
      effort: l.effort,
      result: runResults[statuses.get(l.id) ?? ''] ?? 'Stopped',
      started: l.startedAt,
      ended: l.lastAt,
      subagent: l.kind === 'subagent',
    }))
    .sort((a, b) => b.ended - a.ended)
    .slice(0, 50)
}

// The actor is only known from a non-CLI lane's own role; a CLI lane id says nothing about who decided.
function readVerdict(event: RawEvent): Verdict | undefined {
  if (event.kind !== 'verdict' || !event.taskId) return undefined
  const { criterion, result } = event.data
  if (criterion === undefined || (result !== 'pass' && result !== 'fail')) return undefined
  return {
    at: event.at,
    task: event.taskId,
    criterion: checkedId(criterion, 'criterion id'),
    result,
    actor: event.lane.id.startsWith('cli:') ? null : event.lane.role,
  }
}

function readActivity(feed: Feed) {
  return { lanes: feed.lanes.map(readLane), events: feed.events.map(readEvent) }
}

export function activityData(input: Feed) {
  const feed = readActivity(input)
  const latest = new Map<string, string>()
  const events: Entry[] = []
  for (const event of feed.events) {
    const info = eventInfo(event)
    if (info) {
      const [label, state] = info
      events.push({
        at: event.at,
        role: event.lane.role ?? 'worker',
        task: event.taskId,
        label,
        state,
      })
      latest.set(event.lane.id, label)
    } else if (event.kind === 'tool') {
      const name = event.data.name
      latest.set(
        event.lane.id,
        name === 'Read'
          ? 'Reading files'
          : name === 'Edit' || name === 'Write'
            ? 'Editing files'
            : 'Using tools',
      )
    }
  }
  const lanes: Lane[] = feed.lanes
    .filter((l) => l.kind !== 'cli' && ['active', 'paused', 'failed'].includes(l.status))
    .map((l) => ({
      id: createHash('sha256').update(l.id).digest('hex').slice(0, 20),
      role: l.role && l.role !== 'main' ? l.role : l.kind === 'main' ? 'pm' : 'worker',
      task: l.taskId,
      model: l.model,
      effort: l.effort,
      subagent: l.kind === 'subagent',
      state:
        l.status === 'paused'
          ? 'Paused'
          : l.status === 'failed'
            ? 'Waiting'
            : l.role === 'verifier'
              ? 'Checking'
              : 'Working',
      started: l.startedAt,
      updated: l.lastAt,
      step: latest.get(l.id) ?? 'Session active',
    }))
  const verdicts = feed.events.flatMap((e) => readVerdict(e) ?? [])
  return {
    lanes,
    events: events.sort((a, b) => b.at - a.at).slice(0, 100),
    past: pastRuns(feed),
    verdicts: verdicts.sort((a, b) => b.at - a.at).slice(0, 100),
  }
}

function readEscalation(item: Escalations['escalations'][number]) {
  return {
    id: checkedId(item.id, 'escalation id'),
    taskId: checkedId(item.taskId, 'escalation task'),
    status: item.status,
    type: item.type,
    timestamp: moment(item.timestamp, 'escalation time'),
    decided: !!item.humanDecision,
    summary: optionalText(item.summary, 'escalation summary'),
    classification: item.triage?.classification ?? item.classification ?? null,
    seen: item.seen ?? null,
  }
}

function readCard(card: Cards['cards'][number]) {
  return {
    id: checkedId(card.id, 'card id'),
    kind: card.kind,
    taskIds: idList(card.taskIds, 'card tasks'),
    raisedAt: moment(card.raisedAt, 'card time'),
    resolved: !!card.resolvedAt,
  }
}

const SENSITIVE_TYPES = [
  'missing_credential',
  'architectural_ambiguity',
  'contract_drift',
  'schema_flaw',
]

type Inbox = { plan: Plan; changes: PlanChanges; learnings: Learnings }
type Item = Omit<RequestCard, 'matched'>

function knownTasks(plan: Plan) {
  return new Set(plan.milestones.flatMap((m) => m.tasks.map((t) => t.id)))
}

function accessItem(card: ReturnType<typeof readCard>): Item {
  const signin = card.kind === 'provider_auth'
  return {
    id: 'access/' + card.id,
    source: 'access',
    tasks: card.taskIds,
    raised: card.raisedAt,
    title: signin ? 'Provider sign-in required' : 'Model unavailable',
    reason: signin
      ? 'Restore access in the terminal to continue.'
      : 'The configured model is locked. Check provider access in the terminal.',
    sensitive: true,
    bulk: false,
    change: signin ? 'Sign in to the model provider in the terminal.' : 'Restore access to the model.',
    impact: 'Work that needs this model waits until access is restored.',
    recommendation: null,
    alternatives: [],
    version: null,
  }
}

// The browser gets a fingerprint of Core's stamp, never the stamp: it can be long project text.
export function stampVersion(seen: string | null | undefined): string | null {
  if (!seen) return null
  return createHash('sha256').update(seen).digest('hex')
}

function escalationItem(item: ReturnType<typeof readEscalation>, known: Set<string>): Item {
  const credential = item.type === 'missing_credential'
  const summary = display(item.summary ?? '', 'Open this request on this computer to see the details.')
  const matched = known.has(item.taskId)
  return {
    id: 'review/' + item.id,
    source: 'escalation',
    tasks: [item.taskId],
    raised: item.timestamp,
    title: matched || credential
      ? 'Your decision is required'
      : display(item.summary ?? '', 'Escalation for ' + item.taskId),
    reason: credential ? 'Finish setting up access in the terminal.' : summary,
    sensitive: SENSITIVE_TYPES.includes(item.type),
    bulk: false,
    change: credential ? 'Add the missing credential in the terminal.' : summary,
    impact: 'Task ' + item.taskId + ' stays blocked until this is decided.',
    recommendation: null,
    alternatives: [],
    version: stampVersion(item.seen),
  }
}

function changeParts(body: Loose): string[] {
  const named = (label: string, value: unknown) =>
    Array.isArray(value) && value.length ? [label + value.map(String).join(', ')] : []
  const drop = isRecord(body.drop) ? ['Drop the task: ' + String(body.drop.reason)] : []
  return [
    ...named('Add dependencies: ', body.addDependencies),
    ...named('Remove dependencies: ', body.removeDependencies),
    ...named('Add files: ', body.addTargetFiles),
    ...named('Retire tests: ', body.retiresTests),
    ...named('Add skills: ', body.skills),
    ...(typeof body.notes === 'string' ? ['Notes: ' + body.notes] : []),
    ...(body.verificationCommand ? ['Change the verification command'] : []),
    ...(body.acceptanceMap ? ['Replace the acceptance map'] : []),
    ...(body.release ? ['Release the task'] : []),
    ...drop,
  ]
}

// Notes and added dependencies only; Core's wider low-risk list also drops dependencies.
const LOW_RISK_KEYS = ['addDependencies', 'notes']

/** The one rule for bulk approval: lessons, or plan changes that touch only low-risk keys. */
export function bulkEligible(source: string, sensitive: boolean, change?: Loose): boolean {
  if (sensitive) return false
  if (source === 'lesson') return true
  if (source !== 'plan-change' || !change) return false
  const keys = Object.keys(change)
  return keys.length > 0 && keys.every((key) => LOW_RISK_KEYS.includes(key))
}

function planChangeItem(raw: PlanChanges['changes'][number]): Item {
  const body = record(raw.change, 'plan change')
  const check = raw.check
  const rewired = raw.effects?.rewired.length ?? 0
  const refused = check && !check.ok
  const taskId = checkedId(raw.taskId, 'plan change task')
  const sensitive = !!(body.drop || body.release || body.removeDependencies || body.retiresTests)
  return {
    id: 'plan/' + checkedId(raw.id, 'plan change id'),
    source: 'plan-change',
    tasks: [taskId],
    raised: moment(raw.createdAt, 'plan change time'),
    title: 'Plan change for ' + taskId,
    reason: display(raw.reason, 'A plan change needs your decision.'),
    sensitive,
    bulk: bulkEligible('plan-change', sensitive, body),
    change: display(changeParts(body).join('; '), 'Open the change on this computer.'),
    impact: refused
      ? display(check.reason ?? '', 'Core refused this change.')
      : rewired + ' other task' + (rewired === 1 ? '' : 's') + ' would be rewired.',
    recommendation: refused ? 'Reject it; Core checked it and it does not apply.' : null,
    alternatives: ['Reject the change and keep the plan as it is'],
    version: stampVersion(raw.seen),
    releasesTask: !!body.release,
  }
}

function lessonItem(raw: Learnings['learnings'][number]): Item {
  const taskId = optionalId(raw.taskId, 'lesson task')
  return {
    id: 'lesson/' + checkedId(raw.id, 'lesson id'),
    source: 'lesson',
    tasks: taskId ? [taskId] : [],
    raised: moment(raw.createdAt, 'lesson time'),
    title: display(raw.insight, 'A lesson needs your decision.'),
    reason: display(raw.details ?? '', 'Workers would follow this lesson once approved.'),
    sensitive: false,
    bulk: bulkEligible('lesson', false),
    change: display(raw.insight, 'Open the lesson on this computer.'),
    impact: 'Later workers' + (raw.role ? ' with the ' + display(raw.role, 'matching') + ' role' : '') +
      ' are told this lesson.',
    recommendation: null,
    alternatives: ['Reject the lesson'],
    version: stampVersion(raw.seen),
  }
}

export type ProofRead = { taskId: string; proof: Proof | null }

// A manual criterion waits for a judgement while its outcome is open, and again once its proof is stale.
const isDue = (criterion: ProofCriterion) =>
  criterion.manualReview && (criterion.outcome === 'review' || criterion.stale)

function screenCard(taskId: string, attempt: string | null, criterion: ProofCriterion): Item {
  return {
    id: 'screen/' + taskId + '/' + criterion.id,
    source: 'screen',
    tasks: [taskId],
    // A screen has no time of its own, so it sorts after the dated requests.
    raised: 0,
    title: display(criterion.text, 'A screen needs your judgement.'),
    reason: display(criterion.reason ?? '', 'Judge this screen to finish the task check.'),
    sensitive: false,
    bulk: false,
    change: 'Judge this screen on the task proof.',
    impact: 'Task ' + taskId + ' waits until this is judged.',
    recommendation: null,
    alternatives: [],
    version: null,
    screen: {
      criterion: criterion.id,
      attempt,
      picture: criterion.artifacts.some((a) => a.kind === 'screenshot'),
    },
  }
}

function unreadCard(taskId: string): Item {
  return {
    id: 'screen/' + taskId + '/unread',
    source: 'screen',
    tasks: [taskId],
    raised: 0,
    title: 'Screen could not be read',
    reason: 'Studio could not read the proof for this task. Refresh to try again.',
    sensitive: false,
    bulk: false,
    change: 'Nothing can be judged until the proof is read.',
    impact: 'Task ' + taskId + ' waits until its proof can be read.',
    recommendation: null,
    alternatives: [],
    version: null,
    screen: { criterion: null, attempt: null, picture: false },
  }
}

/** Screens that wait for a judgement, one card each; a task whose proof could not be read gets one card. */
export function screenItems(reads: ProofRead[]): Item[] {
  return reads.flatMap((read) => {
    if (read.proof === null) return [unreadCard(read.taskId)]
    const { attempt, criteria } = read.proof
    return criteria.filter(isDue).map((criterion) => screenCard(read.taskId, attempt, criterion))
  })
}

// The answers `nativ style decide` takes for a rule.
const STYLE_ANSWERS = ['nativ', 'codebase']

/** Style rules that wait for an answer, one card each. */
export function styleItems(decisions: { rule: string; title: string; count: number }[]): Item[] {
  return decisions.map((decision) => {
    const rule = checkedId(decision.rule, 'style rule')
    return {
      id: 'style/' + rule,
      source: 'style',
      tasks: [],
      // Core gives no time for a style rule, so it sorts after the dated requests.
      raised: 0,
      title: display(decision.title, rule),
      reason: 'Found in ' + decision.count + (decision.count === 1 ? ' place.' : ' places.'),
      sensitive: false,
      bulk: false,
      change: 'Choose which style the team follows for this rule.',
      impact: 'The answer sets the style this rule checks.',
      recommendation: null,
      alternatives: [],
      version: null,
      style: { rule, count: decision.count, answers: STYLE_ANSWERS },
    }
  })
}

/** The one inbox: access, escalations, plan changes and lessons that wait for the owner. */
export function ownerRequests(
  cards: Cards,
  escalations: Escalations,
  inbox: Inbox,
  extra: Item[] = [],
): RequestCard[] {
  const known = knownTasks(inbox.plan)
  const items: Item[] = [...extra]
  for (const card of cards.cards.map(readCard)) {
    if (card.resolved || !['provider_auth', 'locked_model'].includes(card.kind)) continue
    items.push(accessItem(card))
  }
  for (const item of escalations.escalations.map(readEscalation)) {
    if (item.status !== 'pending_review' || item.decided) continue
    if (item.classification !== 'REQUIRE_HUMAN_DECISION' && item.type !== 'missing_credential')
      continue
    items.push(escalationItem(item, known))
  }
  for (const raw of inbox.changes.changes) {
    if (raw.status === 'proposed') items.push(planChangeItem(raw))
  }
  for (const raw of inbox.learnings.learnings) {
    if (raw.status === 'proposed') items.push(lessonItem(raw))
  }
  return items
    .map((item) => ({ ...item, matched: item.tasks.every((id) => known.has(id)) }))
    .sort((a, b) => b.raised - a.raised)
}

function decidedItem(prefix: string, raw: Loose): DecidedItem | undefined {
  const status = raw.status
  if (status !== 'approved' && status !== 'rejected') return undefined
  if (typeof raw.decidedAt !== 'string') return undefined
  const taskId = optionalId(raw.taskId, 'decided task')
  return {
    id: prefix + checkedId(raw.id, 'decided id'),
    tasks: taskId ? [taskId] : [],
    decision: status,
    actor: typeof raw.decidedBy === 'string' ? display(raw.decidedBy, '') || null : null,
    at: moment(raw.decidedAt, 'decision time'),
  }
}

/** Recently decided plan changes and lessons, newest first. */
export function decidedHistory(changes: PlanChanges, learnings: Learnings): DecidedItem[] {
  return [
    ...changes.changes.flatMap((c) => decidedItem('plan/', c) ?? []),
    ...learnings.learnings.flatMap((l) => decidedItem('lesson/', l) ?? []),
  ]
    .sort((a, b) => b.at - a.at)
    .slice(0, 20)
}
