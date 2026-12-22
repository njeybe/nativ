import { ArrowRight, ChevronRight, Clock3 } from 'lucide-react'
import { Button } from '../../components/ui/Button'
import { Card } from '../../components/ui/Card'
import { EmptyState } from '../../components/ui/EmptyState'
import { RoleMark } from '../RoleMark'
import { label, stamp } from '../summary'
import type { Lane } from '../contract'
import type { View } from '../view'

const windowMinutes = 10
const ticks = windowMinutes * 4

// The track covers the last window up to the snapshot and never extends a stale lane to now.
function RunTrack({ lane, at }: { lane: Lane; at: number }) {
  const span = (windowMinutes * 60000) / ticks
  const first = at - windowMinutes * 60000
  const end = Math.min(lane.updated, at)
  const step = lane.state === 'Checking' ? 'check' : 'work'
  return (
    <span className="run-track" aria-hidden="true">
      {Array.from({ length: ticks }, (_, i) => {
        const from = first + i * span
        const filled = lane.started < from + span && end >= from
        return <i key={i} data-step={filled ? step : undefined} />
      })}
    </span>
  )
}

export function ActiveRuns({ view }: { view: View }) {
  const { data, offline, navigate, open } = view
  const lanes = data.lanes.filter((l) => l.state === 'Working' || l.state === 'Checking')
  const unreported = data.tasks.filter(
    (t) => t.status === 'Running' && !data.lanes.some((l) => l.task === t.id),
  )
  const queued = data.tasks.filter((t) => t.status === 'Queued').length
  const empty = !lanes.length && !unreported.length
  return (
    <Card className="agent-panel monitor-runs">
      <header>
        <h2>
          {offline ? 'Last known runs' : 'Active agents'}
          <span className="agent-count">{lanes.length}</span>
        </h2>
        <Button variant="link" onClick={() => navigate('Agents')}>
          All agents <ArrowRight size={16} />
        </Button>
      </header>
      {lanes.map((l) => {
        const task = data.tasks.find((t) => t.id === l.task)
        const minutes = Math.max(0, Math.round((data.at - l.started) / 60000))
        return (
          <Button key={l.id} className="brief" onClick={() => open({ kind: 'lane', id: l.id })}>
            <RoleMark role={l.role} />
            <span className="agent-label">
              <b>{label(l.role)}</b>
              <span className="model-name">
                {[l.model ?? 'Model unreported', l.effort].filter(Boolean).join(' · ')}
              </span>
            </span>
            <span className="agent-task">
              {task?.title ?? l.step}
              {l.task && <small> #{l.task}</small>}
            </span>
            <span className="elapsed">
              <Clock3 size={14} />
              <time>{minutes} min</time>
            </span>
            <ChevronRight className="row-arrow" size={17} />
            <span
              className="phase-line"
              title={'Started ' + stamp(l.started) + ' · last report ' + stamp(l.updated)}
            >
              <RunTrack lane={l} at={data.at} />
              <span className="phase-text" data-step={l.state === 'Checking' ? 'check' : 'work'}>
                {l.state} · {l.step}
              </span>
            </span>
          </Button>
        )
      })}
      {unreported.map((t) => (
        <Button key={t.id} className="brief" onClick={() => open({ kind: 'task', id: t.id })}>
          <RoleMark role={t.role} />
          <span className="agent-label">
            <b>{label(t.role)}</b>
            <span className="model-name">No run reported</span>
          </span>
          <span className="agent-task">
            {t.title} <small>#{t.id}</small>
          </span>
          <ChevronRight className="row-arrow" size={17} />
        </Button>
      ))}
      {empty && (
        <EmptyState title={data.past.length ? 'No agents running' : 'No runs reported'}>
          {!data.past.length && (
            <p>
              {queued
                ? 'The plan has ' + queued + (queued === 1 ? ' queued task.' : ' queued tasks.')
                : 'Agent runs will appear here when they start.'}
            </p>
          )}
          <Button variant="link" onClick={() => navigate('Tasks')}>
            View tasks <ArrowRight size={16} />
          </Button>
        </EmptyState>
      )}
    </Card>
  )
}
