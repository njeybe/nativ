import {
  Activity,
  ArrowRight,
  ChevronRight,
  CircleCheck,
  Clock3,
  OctagonAlert,
  Radio,
  Square,
} from 'lucide-react'
import { Button } from '../../components/ui/Button'
import { EmptyState } from '../../components/ui/EmptyState'
import { RoleMark } from '../RoleMark'
import { label, stamp, time } from '../summary'
import type { View } from '../view'
import { axisTicks, runSpan } from './runSpans'

interface Run {
  id: string
  role: string | null
  task: string | null
  model: string | null
  effort: string | null
  state: string
  tone: string
  started: number
  last: number
}

function runs(data: View['data']): Run[] {
  const current = data.lanes.map((l) => ({ ...l, tone: l.state, last: l.updated }))
  const past = data.past.map((p) => ({ ...p, state: p.result, tone: 'Stopped', last: p.ended }))
  return [...current, ...past]
}

function Identity({ run, view }: { run: Run; view: View }) {
  const title = view.data.tasks.find((t) => t.id === run.task)?.title ?? run.task
  const model = run.model ?? 'Model not reported'
  return (
    <span className="run-identity">
      {run.role && <RoleMark role={run.role} />}
      <span className="run-text">
        <b>{run.role ? label(run.role) : 'Role not reported'}</b>
        <span className="agent-task">
          {title}
          {run.task && title !== run.task && <small> {run.task}</small>}
        </span>
        <span className="run-model">{run.effort ? model + ' · ' + run.effort : model}</span>
      </span>
    </span>
  )
}

const stateIcons: Record<string, typeof Activity> = {
  Working: Activity,
  Checking: Activity,
  Paused: Clock3,
  Waiting: Clock3,
  Completed: CircleCheck,
  Aborted: OctagonAlert,
  Stopped: Square,
}

function Row({ run, view, minutes }: { run: Run; view: View; minutes: number }) {
  const { data, open } = view
  const span = runSpan(run.started, run.last, data.at, minutes)
  if (!span) return null
  const finished = run.tone === 'Stopped'
  const ending = finished ? 'Ended ' : 'Last report '
  const detail = 'Started ' + time(run.started) + ' · ' + ending + time(run.last)
  const title = 'Started ' + stamp(run.started) + ' · ' + ending.toLowerCase() + stamp(run.last)
  const Icon = stateIcons[run.state] ?? Activity
  const elapsed = Math.max(0, Math.round(((finished ? run.last : data.at) - run.started) / 60000))
  return (
    <Button className="timeline-row" onClick={() => open({ kind: 'lane', id: run.id })}>
      <Identity run={run} view={view} />
      <span className="time-plot" title={title}>
        <span className="time-grid" aria-hidden="true">
          {axisTicks(data.at, minutes).map((tick) => (
            <i key={tick} />
          ))}
        </span>
        <span className="time-lane" aria-hidden="true">
          <i
            className={span.width < 1 ? 'time-bar point' : 'time-bar'}
            style={{ left: span.left + '%', width: span.width + '%' }}
          />
        </span>
        <span className="time-caption">{detail}</span>
      </span>
      <span className="run-result">
        <span className={'run-state ' + run.tone}>
          <Icon size={15} />
          {run.state}
        </span>
        <small>{elapsed} min</small>
      </span>
      <ChevronRight size={17} className="row-arrow" />
    </Button>
  )
}

function unreportedTasks(data: View['data']) {
  return data.tasks.filter(
    (t) => t.status === 'Running' && !data.lanes.some((l) => l.task === t.id),
  )
}

function Unreported({ view }: { view: View }) {
  return unreportedTasks(view.data).map((t) => (
    <Button
      key={t.id}
      className="timeline-row unreported"
      onClick={() => view.open({ kind: 'task', id: t.id })}
    >
      <span className="run-identity">
        <RoleMark role={t.role} />
        <span className="run-text">
          <b>{label(t.role)}</b>
          <span className="agent-task">
            {t.title} <small>{t.id}</small>
          </span>
          <span className="run-model">Model not reported</span>
        </span>
      </span>
      <span className="no-run">No run reported</span>
      <span className="run-result" />
      <ChevronRight size={17} className="row-arrow" />
    </Button>
  ))
}

function Empty({ view, title, quiet }: { view: View; title: string; quiet?: boolean }) {
  const queued = view.data.tasks.filter((t) => t.status === 'Queued').length
  const waiting = queued
    ? 'The plan has ' + queued + (queued === 1 ? ' queued task.' : ' queued tasks.')
    : 'Agent runs will appear here when they start.'
  return (
    <EmptyState title={title} icon={<Radio size={24} />}>
      {!quiet && <p>{waiting}</p>}
      <Button variant="link" onClick={() => view.navigate('Tasks')}>
        View tasks <ArrowRight size={16} />
      </Button>
    </EmptyState>
  )
}

export function LiveTimeline({ view, minutes }: { view: View; minutes: number }) {
  const { data } = view
  const all = runs(data)
  const visible = all.filter((r) => runSpan(r.started, r.last, data.at, minutes))
  const unreported = unreportedTasks(data).length > 0
  const working = data.lanes.some((l) => l.state === 'Working' || l.state === 'Checking')
  const ticks = axisTicks(data.at, minutes)
  if (!all.length && !unreported) return <Empty view={view} title="No runs reported" />
  return (
    <div className="run-timeline">
      <span className="sr-only">
        Run activity from {time(ticks[0])} to {time(data.at)}
      </span>
      <div className="time-axis" aria-hidden="true">
        <span>Agent and task</span>
        <div>
          {ticks.map((tick, i) => (
            <time key={tick} style={{ left: (100 * i) / (ticks.length - 1) + '%' }}>
              {time(tick)}
            </time>
          ))}
        </div>
        <span>Latest state</span>
      </div>
      <Unreported view={view} />
      {visible.map((run) => (
        <Row key={run.id} run={run} view={view} minutes={minutes} />
      ))}
      {!working && !unreported && <Empty view={view} title="No agents running" quiet />}
      {all.length > 0 && !visible.length && (
        <EmptyState title="No runs in this window" icon={<Radio size={24} />} />
      )}
      <footer className="time-key">
        <span>
          <i className="time-bar" />
          Start to last report
        </span>
        <span>
          <i className="time-marker" />
          Last report
        </span>
        <p>A bar includes any pauses. The state shows the latest report only.</p>
      </footer>
    </div>
  )
}
