import type { ReactNode } from 'react'
import {
  Activity,
  BellDot,
  ChevronRight,
  CircleAlert,
  CircleCheck,
  Clock3,
  RotateCw,
} from 'lucide-react'
import { z } from 'zod'
import { Button } from '../../components/ui/Button'
import { Card } from '../../components/ui/Card'
import { Skeleton } from '../../components/ui/Skeleton'
import { api } from '../client'
import { inbox } from '../request-list'
import type { Snapshot } from '../contract'
import type { View } from '../view'

const reportSchema = z.object({
  results: z.array(z.object({ taskId: z.string(), text: z.string(), completedAt: z.string() })),
  cost: z.object({
    usd: z.number().nullable(),
    pricedRecords: z.number(),
    unpricedRecords: z.number(),
  }),
  openRisks: z.array(z.object({ kind: z.string(), taskId: z.string().nullable(), text: z.string() })),
})
const weekReplySchema = z.object({ ok: z.literal(true), report: reportSchema })

export type WeekReport = z.infer<typeof reportSchema>
export type WeekState =
  | { status: 'loading' }
  | { status: 'ready'; report: WeekReport }
  | { status: 'unavailable' }
  | { status: 'error' }

// The calendar week in the browser's zone; the host refuses anything else.
export async function readWeek(): Promise<WeekReport> {
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone
  const query = new URLSearchParams({ period: 'this-week', timeZone: zone })
  return weekReplySchema.parse(await api('report?' + query.toString())).report
}

const UNWRITTEN_NAME = 'The milestone name is not written yet.'
const UNWRITTEN_TITLE = 'The team has not written this in plain words yet.'
const NO_PROBLEM = 'The team has not described the problem yet.'

function plural(count: number, one: string, many: string) {
  return count === 1 ? one : many
}

function money(usd: number) {
  return usd.toLocaleString('en-US', { style: 'currency', currency: 'USD' })
}

// The weekly report is the Reports section of Activity; the hash keeps that section open.
export function openWeekReport() {
  location.hash = 'page=Activity&activity=reports'
}

// A date the team gave, as "Friday, 18 December"; the date has no time zone, so it is read as UTC.
function dateLine(day: string) {
  const at = new Date(day + 'T00:00:00Z')
  const weekday = at.toLocaleDateString('en-GB', { weekday: 'long', timeZone: 'UTC' })
  const date = at.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', timeZone: 'UTC' })
  return `${weekday}, ${date}`
}

// A task's own date is its finish; a milestone date was given for the whole goal, so say that.
function finishLine(taskDay: string | null | undefined, goalDay: string | null | undefined) {
  if (taskDay) return `The team expects to finish on ${dateLine(taskDay)}.`
  if (goalDay) return `The whole goal is expected on ${dateLine(goalDay)}.`
  return 'No finish date yet.'
}

function joined(parts: (string | undefined)[]) {
  return parts.filter(Boolean).join(' ') || undefined
}

interface RowProps {
  icon: ReactNode
  kind: string
  tone?: 'wait' | 'ok' | 'bad'
  title: ReactNode
  desc?: string
  onOpen?: () => void
  opener?: string
  action?: ReactNode
}

function BusinessRow({ icon, kind, tone, title, desc, onOpen, opener, action }: RowProps) {
  const body = (
    <>
      <span className={('business-kind ' + (tone ?? '')).trim()}>
        {icon}
        {kind}
      </span>
      <span className="business-text">
        <span className="business-title">{title}</span>
        {desc && <small>{desc}</small>}
      </span>
    </>
  )
  if (onOpen) {
    return (
      <Button className="business-row" data-opener={opener} onClick={onOpen}>
        {body}
        <ChevronRight size={18} className="row-arrow" />
      </Button>
    )
  }
  return (
    <div className="business-row">
      {body}
      {action}
    </div>
  )
}

interface Props {
  data: Snapshot
  week: WeekState
  view: View
  onRetry: () => void
}

export function BusinessPanel({ data, week, view, onRetry }: Props) {
  const { open, navigate } = view
  const milestone = data.milestones.find((m) => m.id === data.active)
  const tasks = data.tasks.filter((t) => t.milestone === data.active)
  const running = tasks.filter((t) => t.status === 'Running')
  // Blocked work counts across milestones: a stuck task in another milestone still needs the owner.
  const blocked = data.tasks.filter((t) => t.status === 'Blocked')
  const { pending, count } = inbox(data)
  const first = pending[0]
  const ready = week.status === 'ready' ? week.report : undefined
  const weekText = week.status === 'unavailable' ? 'Not available here.' : 'Couldn’t load this week.'
  const weekMissing = week.status === 'loading' ? <Skeleton label="Loading" rows={1} /> : weekText
  const finished = ready?.results[0]
  const risk = blocked[0]
  const openRisk = ready?.openRisks[0]
  const work = running[0]

  function openAtRisk() {
    if (blocked.length > 1) navigate('Tasks', 'Blocked', '')
    else if (risk) open({ kind: 'task', id: risk.id })
  }

  return (
    <Card className="business-panel">
      <div className="business-head">
        <small>{data.project} · This week</small>
        <h2>{milestone?.outcomeName ?? UNWRITTEN_NAME}</h2>
      </div>
      <BusinessRow
        icon={<BellDot size={18} />}
        kind="Needs you"
        tone={count ? 'wait' : undefined}
        title={
          first?.explanation?.question ??
          (count ? 'There’s no plain explanation yet.' : 'You’re all caught up.')
        }
        desc={
          count
            ? joined([
                count > 1
                  ? `${count - 1} more ${plural(count - 1, 'decision', 'decisions')} waiting.`
                  : undefined,
                first && !first.explanation
                  ? 'We don’t know what either choice would mean for your shop.'
                  : undefined,
              ])
            : undefined
        }
        onOpen={() => open({ kind: 'requests' })}
        opener="needs-you-row"
      />
      <BusinessRow
        icon={<CircleCheck size={18} />}
        kind="Finished"
        tone="ok"
        title={
          finished
            ? finished.text
            : week.status === 'ready'
              ? 'Nothing finished this week yet.'
              : weekMissing
        }
        desc={
          ready && ready.results.length > 1 ? `${ready.results.length - 1} more finished.` : undefined
        }
        onOpen={() => navigate('Tasks', 'Done')}
      />
      <BusinessRow
        icon={<Clock3 size={18} />}
        kind="In progress"
        title={work ? (work.outcomeTitle ?? UNWRITTEN_TITLE) : 'Nothing in progress right now.'}
        desc={work ? finishLine(work.outcomeExpectedAt, milestone?.outcomeExpectedAt) : undefined}
        onOpen={() => navigate('Tasks', 'Running')}
      />
      <BusinessRow
        icon={<CircleAlert size={18} />}
        kind="At risk"
        tone="bad"
        title={
          risk
            ? (risk.outcomeTitle ?? UNWRITTEN_TITLE)
            : (openRisk?.text ?? (week.status === 'ready' ? 'Nothing at risk right now.' : weekMissing))
        }
        desc={
          risk
            ? joined([
                risk.outcomeProblem ?? NO_PROBLEM,
                blocked.length > 1 ? `${blocked.length - 1} more at risk.` : undefined,
              ])
            : undefined
        }
        onOpen={risk ? openAtRisk : undefined}
      />
      <CostRow week={week} onRetry={onRetry} />
    </Card>
  )
}

function CostRow({ week, onRetry }: { week: WeekState; onRetry: () => void }) {
  if (week.status === 'loading') {
    return (
      <BusinessRow
        icon={<Activity size={18} />}
        kind="Cost"
        title={<Skeleton label="Loading" rows={1} />}
      />
    )
  }
  if (week.status === 'unavailable') {
    return (
      <BusinessRow icon={<Activity size={18} />} kind="Cost" title="The cost is not available here." />
    )
  }
  if (week.status === 'error') {
    return (
      <BusinessRow
        icon={<Activity size={18} />}
        kind="Cost"
        title="Couldn’t load the cost."
        action={
          <Button variant="link" onClick={onRetry}>
            <RotateCw size={16} /> Try again
          </Button>
        }
      />
    )
  }
  const { cost } = week.report
  const unpriced = cost.unpricedRecords > 0 ? 'Some AI use has no price yet.' : undefined
  if (cost.usd === null) {
    return (
      <BusinessRow
        icon={<Activity size={18} />}
        kind="Cost"
        title="No cost estimate is available."
        desc={unpriced}
        onOpen={openWeekReport}
      />
    )
  }
  return (
    <BusinessRow
      icon={<Activity size={18} />}
      kind="Cost"
      title={`${money(cost.usd)} estimated this week`}
      desc={joined(['Based on recorded AI use. Your bill may differ.', unpriced])}
      onOpen={openWeekReport}
    />
  )
}
