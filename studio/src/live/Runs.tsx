import { ChevronRight, Radio } from 'lucide-react'
import { Button } from '../components/ui/Button'
import { Card } from '../components/ui/Card'
import { ListRow } from '../components/ui/ListRow'
import { EmptyState } from '../components/ui/EmptyState'
import { RoleMark } from './RoleMark'
import { label, stamp } from './summary'
import type { View } from './view'

export function Runs({ view, compact = false }: { view: View; compact?: boolean }) {
  const { data, offline, navigate, open } = view
  const live = data.lanes.filter((l) => l.state === 'Working' || l.state === 'Checking')
  const lanes = compact ? live : data.lanes
  const unreported = data.tasks.filter(
    (t) => t.status === 'Running' && !data.lanes.some((l) => l.task === t.id),
  )
  return (
    <Card className="monitor-runs">
      <header>
        <h2>{offline ? 'Last known runs' : compact ? 'Active agents' : 'Agent runs'}</h2>
        {compact ? (
          <Button variant="link" onClick={() => navigate('Agents')}>
            All runs <ChevronRight size={16} />
          </Button>
        ) : (
          <small>{live.length} active</small>
        )}
      </header>
      {lanes.map((l) => {
        const task = data.tasks.find((t) => t.id === l.task)
        return (
          <ListRow
            key={l.id}
            onClick={() => open({ kind: 'lane', id: l.id })}
            leading={<RoleMark role={l.role} />}
            description={task?.title ?? l.task ?? l.step}
            trailing={<span className={'run-state ' + l.state}>{l.state}</span>}
          >
            <b>{label(l.role)}</b>
            {l.subagent && <small className="subagent">Subagent</small>}
            <span className="run-model">
              {l.model ?? 'Model unreported'}
              {l.effort && ' · ' + l.effort}
            </span>
          </ListRow>
        )
      })}
      {unreported.map((t) => (
        <ListRow
          key={t.id}
          leading={<RoleMark role={t.role} />}
          description={t.title}
          onClick={() => open({ kind: 'task', id: t.id })}
        >
          <b>{label(t.role)}</b> · No run reported
        </ListRow>
      ))}
      {!compact &&
        data.past.map((p) => {
          const task = data.tasks.find((t) => t.id === p.task)
          return (
            <ListRow
              key={p.id}
              onClick={() => open({ kind: 'lane', id: p.id })}
              leading={p.role && <RoleMark role={p.role} />}
              description={[task?.title ?? p.task, stamp(p.ended)].filter(Boolean).join(' · ')}
              trailing={<span className="run-state Stopped">{p.result}</span>}
            >
              <b>{p.role ? label(p.role) : 'Role not reported'}</b>
              <span className="run-model">
                {p.model ?? 'Model unreported'}
                {p.effort && ' · ' + p.effort}
              </span>
            </ListRow>
          )
        })}
      {!lanes.length && !unreported.length && !(!compact && data.past.length) && (
        <EmptyState title="No agents running" icon={<Radio size={24} />}>
          <Button variant="link" onClick={() => navigate('Tasks')}>
            View tasks
          </Button>
        </EmptyState>
      )}
    </Card>
  )
}
