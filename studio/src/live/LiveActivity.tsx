import { ArrowRight } from 'lucide-react'
import { icons } from '../components/Status'
import { Card } from '../components/ui/Card'
import { EmptyState } from '../components/ui/EmptyState'
import { ListRow } from '../components/ui/ListRow'
import { IconButton } from '../components/ui/IconButton'
import { label, stamp, time } from './summary'
import type { Entry, Snapshot, Verdict } from './contract'
import type { Panel, View } from './view'

export function verdictLabel(v: Verdict) {
  return 'Criterion ' + v.criterion + (v.result === 'pass' ? ' passed' : ' failed')
}

export function verdictActor(v: Verdict) {
  return v.actor ? 'Decided by ' + label(v.actor) : 'Actor unknown'
}

function eventRun(data: Snapshot, event: Entry): Panel | undefined {
  // The snapshot omits the lane id on events. Only link an unambiguous role and time.
  const role = event.role === 'main' ? 'pm' : event.role
  const matches = [...data.lanes, ...data.past].filter((run) => {
    const end = 'ended' in run ? run.ended : run.updated
    return (run.role ?? 'worker') === role && run.started <= event.at && event.at <= end
  })
  if (matches.length === 1) return { kind: 'lane', id: matches[0].id }
}

export function LiveActivity({ view, compact = false }: { view: View; compact?: boolean }) {
  const { data, open, navigate } = view
  const verdicts = data.verdicts.map((v) => ({
    at: v.at,
    task: v.task,
    label: verdictLabel(v),
    state: v.result === 'pass' ? ('Done' as const) : ('Blocked' as const),
    who: verdictActor(v),
    run: undefined,
  }))
  const entries = data.events.map((event) => ({
    ...event,
    who: label(event.role),
    run: event.task ? undefined : eventRun(data, event),
  }))
  const merged = [...entries, ...verdicts].sort((a, b) => b.at - a.at)
  const events = compact ? merged.slice(0, 4) : merged
  return (
    <Card className="activity">
      <header>
        <h2>{compact ? 'Recent activity' : 'Activity log'}</h2>
        {compact && (
          <IconButton variant="link" label="Full activity" onClick={() => navigate('Activity')}>
            <ArrowRight size={18} />
          </IconButton>
        )}
      </header>
      {events.map((event, index) => {
        const Icon = icons[event.state]
        const task = data.tasks.find((t) => t.id === event.task)
        const panel: Panel | undefined = task ? { kind: 'task', id: task.id } : event.run
        const key = event.at + '-' + index
        const description = [event.who, event.task, !compact && task?.title]
          .filter(Boolean)
          .join(' · ')
        const at = (
          <time dateTime={new Date(event.at).toISOString()}>
            {compact ? time(event.at) : stamp(event.at)}
          </time>
        )
        return panel ? (
          <ListRow
            key={key}
            className={event.state}
            leading={<Icon size={17} />}
            trailing={at}
            description={description}
            chevron={!compact}
            onClick={() => open(panel)}
          >
            {event.label}
          </ListRow>
        ) : (
          <div key={key} className={'line ' + event.state}>
            <Icon size={17} />
            <span className="grow">
              {event.label}
              <small>{description}</small>
            </span>
            {at}
          </div>
        )
      })}
      {!events.length && <EmptyState title="No recent activity" />}
    </Card>
  )
}
