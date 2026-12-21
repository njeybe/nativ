import { ArrowRight } from 'lucide-react'
import { historyEntries } from '../data/history'
import { time } from '../data/tasks'
import type { Studio } from '../studio'
import { ActivityHistory } from './activity/ActivityHistory'
import { icons } from './Status'
import { Card } from './ui/Card'
import { EmptyState } from './ui/EmptyState'
import { Button } from './ui/Button'
import { ListRow } from './ui/ListRow'

interface Props {
  studio: Studio
  compact?: boolean
  query?: string
  clear?: () => void
}

export function ActivityLog({ studio, compact, query = '', clear }: Props) {
  const { events, tasks, open, navigate, choices } = studio
  const entries = historyEntries(events, tasks, choices)
  if (!compact) return <ActivityHistory {...{ studio, entries, query, clear }} />

  return (
    <Card className="recent">
      <header>
        <h2>Recent activity</h2>
        <Button variant="link" aria-label="View all activity" onClick={() => navigate('Activity')}>
          View all <ArrowRight size={16} />
        </Button>
      </header>
      {entries.slice(0, 3).map(({ minute, task, label, state }) => {
        const Icon = icons[state]
        return (
          <ListRow
            key={minute + '-' + task.id}
            className={state}
            onClick={() => open(task)}
            leading={<Icon size={17} />}
            trailing={<time>{time(minute)}</time>}
            chevron={false}
          >
            {label}
            <small>
              {task.role} · #{task.id}
            </small>
          </ListRow>
        )
      })}
      {!events.length && <EmptyState title="No activity yet" />}
    </Card>
  )
}
