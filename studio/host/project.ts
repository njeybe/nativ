import type { z } from 'zod'
import { createHash } from 'node:crypto'
import type {
  activityResponse,
  attentionResponse,
  escalationsResponse,
  tasksResponse,
} from '../../src/modules/studio-api/index.ts'
import type { Entry, Lane, PastRun, RequestCard, Verdict, Work } from '../src/live/contract.ts'

type Plan = z.infer<typeof tasksResponse>
type Cards = z.infer<typeof attentionResponse>
type Feed = z.infer<typeof activityResponse>
type Escalations = z.infer<typeof escalationsResponse>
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

function readTask(raw: Plan['milestones'][number]['tasks'][number]) {
  const breaker = raw.circuitBreaker
  return {
    id: checkedId(raw.id, 'task id'),
    title: raw.title,
    role: optionalId(raw.assignedSubagent, 'task role'),
    status: taskStatus(raw.status),
    notes: optionalText(raw.notes, 'task notes'),
    planned: recorded(raw.recommendedModel, 'task model'),
    dependencies: idList(raw.dependencies, 'task dependencies'),
    isAvailable: raw.isAvailable,
    tripped: isRecord(breaker) && breaker.tripped === true,
  }
}

function readPlan(plan: Plan) {
  return {
    activeMilestoneId: optionalId(plan.activeMilestoneId, 'milestone id'),
    milestones: plan.milestones.map((m) => ({
      id: checkedId(m.id, 'milestone id'),
      name: m.name,
      completed: text(m.status, 'milestone status') === 'completed',
      archived: !!m.archived,
      tasks: m.tasks.map(readTask),
    })),
  }
}

/** The project name from a parsed tasks response. A missing name stops the host. */
export function projectName(plan: Plan): string {
  if (plan.projectName) return plan.projectName
  return reject('project name')
}

// Only these short display fields can contain project text. Never pass through a Core object.
function display(text: string, fallback: string) {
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
                : 'Open the task on the host for the reason.',
            )
          : null,
    })),
  )
  const milestones = read.map((m) => ({
    id: m.id,
    name: display(m.name, m.id),
    completed: m.completed,
    archived: m.archived,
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

export function ownerRequests(cards: Cards, escalations: Escalations): RequestCard[] {
  const items: RequestCard[] = []
  for (const card of cards.cards.map(readCard)) {
    if (card.resolved || !['provider_auth', 'locked_model'].includes(card.kind)) continue
    const signin = card.kind === 'provider_auth'
    items.push({
      id: 'access/' + card.id,
      tasks: card.taskIds,
      raised: card.raisedAt,
      title: signin ? 'Provider sign-in required' : 'Model unavailable',
      reason: signin
        ? 'Restore access on the host to continue.'
        : 'The configured model is locked. Check provider access on the host.',
    })
  }
  for (const item of escalations.escalations.map(readEscalation)) {
    if (item.status !== 'pending_review' || item.decided) continue
    if (item.classification !== 'REQUIRE_HUMAN_DECISION' && item.type !== 'missing_credential')
      continue
    items.push({
      id: 'review/' + item.id,
      tasks: [item.taskId],
      raised: item.timestamp,
      title: 'Owner decision required',
      reason:
        item.type === 'missing_credential'
          ? 'Finish setting up access on the host.'
          : display(item.summary ?? '', 'Open this request on the host to see the details.'),
    })
  }
  return items.sort((a, b) => b.raised - a.raised)
}
