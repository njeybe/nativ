import { z } from 'zod'
import { createHash } from 'node:crypto'
import type { Entry, Lane, RequestCard, Work } from '../src/live/contract.ts'

const identifier = z
  .string()
  .min(1)
  .max(200)
  .regex(/^[\w./:@+-]+$/)
const optionalId = identifier.nullish()
const recordedModel = z
  .string()
  .nullish()
  .transform((value) => (value ? display(value, '') || null : null))
const date = z
  .string()
  .refine((value) => Number.isFinite(Date.parse(value)))
  .transform(Date.parse)
const states = {
  pending: 'Queued',
  in_progress: 'Running',
  completed: 'Done',
  blocked: 'Blocked',
  dropped: 'Dropped',
} as const
const status = z.enum(Object.keys(states) as (keyof typeof states)[])

const task = z.object({
  id: identifier,
  title: z.string(),
  assignedSubagent: optionalId,
  status,
  notes: z.string().nullish(),
  recommendedModel: recordedModel,
  dependencies: z.array(identifier).default([]),
  isAvailable: z.boolean().optional(),
  circuitBreaker: z.object({ tripped: z.boolean().optional() }).nullish(),
})

export const projectSchema = z.object({
  ok: z.literal(true),
  projectName: z.string().min(1),
  activeMilestoneId: optionalId,
  milestones: z.array(
    z.object({
      id: identifier,
      name: z.string(),
      status: z.string(),
      archived: z.unknown().optional(),
      tasks: z.array(task),
    }),
  ),
})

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

export function projectData(input: unknown) {
  const plan = projectSchema.parse(input)
  const finished = new Set(
    plan.milestones.flatMap((m) => m.tasks.filter((t) => t.status === 'completed').map((t) => t.id)),
  )
  const tasks: Work[] = plan.milestones.flatMap((m) =>
    m.tasks.map((t) => ({
      id: t.id,
      title: display(t.title, t.id),
      role: t.assignedSubagent ?? 'worker',
      milestone: m.id,
      status: states[t.status],
      planned: t.recommendedModel ?? null,
      waiting:
        t.status === 'pending' && t.isAvailable === false
          ? t.dependencies.filter((id) => !finished.has(id))
          : [],
      reason:
        t.status === 'blocked'
          ? display(
              t.notes ?? '',
              t.circuitBreaker?.tripped
                ? 'Verification stopped after repeated failures.'
                : 'Open the task on the host for the reason.',
            )
          : null,
    })),
  )
  const milestones = plan.milestones.map((m) => ({
    id: m.id,
    name: display(m.name, m.id),
    completed: m.status === 'completed',
    archived: !!m.archived,
  }))
  const active =
    milestones.find((m) => m.id === plan.activeMilestoneId) ??
    milestones.find((m) => !m.completed) ??
    milestones.at(-1)
  return { project: display(plan.projectName, 'Project'), active: active?.id ?? null, milestones, tasks }
}

const activity = z.object({
  ok: z.literal(true),
  lanes: z.array(
    z.object({
      id: z.string(),
      kind: z.string(),
      status: z.string(),
      role: optionalId,
      model: recordedModel,
      effort: optionalId,
      startedAt: date,
      lastAt: date,
      task: z.object({ id: identifier }).nullish(),
    }),
  ),
  events: z.array(
    z.object({
      at: date,
      kind: z.string(),
      lane: z.object({ id: z.string(), role: optionalId }),
      task: z.object({ id: identifier }).nullish(),
      data: z.record(z.string(), z.unknown()),
    }),
  ),
})

type RawEvent = z.infer<typeof activity>['events'][number]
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

export function activityData(input: unknown) {
  const feed = activity.parse(input)
  const latest = new Map<string, string>()
  const events: Entry[] = []
  for (const event of feed.events) {
    const info = eventInfo(event)
    if (info) {
      const [label, state] = info
      events.push({
        at: event.at,
        role: event.lane.role ?? 'worker',
        task: event.task?.id ?? null,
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
      task: l.task?.id ?? null,
      model: l.model ?? null,
      effort: l.effort ?? null,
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
  return { lanes, events: events.sort((a, b) => b.at - a.at).slice(0, 100) }
}

const attention = z.object({
  ok: z.literal(true),
  cards: z.array(
    z.object({
      id: identifier,
      kind: z.string(),
      taskIds: z.array(identifier),
      raisedAt: date,
      resolvedAt: z.string().nullish(),
    }),
  ),
})
const escalation = z.object({
  ok: z.literal(true),
  escalations: z.array(
    z.object({
      id: identifier,
      taskId: identifier,
      status: z.string(),
      type: z.string(),
      timestamp: date,
      humanDecision: z.unknown().optional(),
      summary: z.string().optional(),
      classification: z.string().optional(),
      triage: z.object({ classification: z.string().optional() }).nullish(),
    }),
  ),
})

export function ownerRequests(cards: unknown, escalations: unknown): RequestCard[] {
  const items: RequestCard[] = []
  for (const card of attention.parse(cards).cards) {
    if (card.resolvedAt || !['provider_auth', 'locked_model'].includes(card.kind)) continue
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
  for (const item of escalation.parse(escalations).escalations) {
    if (item.status !== 'pending_review' || item.humanDecision) continue
    const classification = item.triage?.classification ?? item.classification
    if (classification !== 'REQUIRE_HUMAN_DECISION' && item.type !== 'missing_credential') continue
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
