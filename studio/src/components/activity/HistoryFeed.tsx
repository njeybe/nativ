import { useState } from 'react'
import { ChevronDown, CircleCheck, History, Search } from 'lucide-react'
import type { HistoryEntry } from '../../data/history'
import { lastVisitMinute, time, type Task } from '../../data/tasks'
import { icons } from '../Status'
import { Button } from '../ui/Button'
import { EmptyState } from '../ui/EmptyState'
import { ListRow } from '../ui/ListRow'

interface Props {
  entries: HistoryEntry[]
  open: (task: Task) => void
  filtered: boolean
  failures?: boolean
  reset: () => void
}

export function HistoryFeed({ entries, open, filtered, failures, reset }: Props) {
  const [expanded, setExpanded] = useState(false)
  const recent = entries.filter(({ minute }) => minute > lastVisitMinute)
  const earlier = recent.length && !filtered ? entries.length - recent.length : 0
  const shown = earlier && !expanded ? recent : entries

  if (!entries.length) {
    if (!filtered) return <EmptyState icon={<History />} title="No activity yet" />
    return (
      <EmptyState
        icon={failures ? <CircleCheck /> : <Search />}
        title={failures ? 'No failures in this view' : 'No matching events'}
      >
        <Button variant="link" onClick={reset}>
          Show all events
        </Button>
      </EmptyState>
    )
  }

  return (
    <div className="history-feed">
      {shown.map(({ minute, task, label, model, state }) => {
        const Icon = icons[state]
        return (
          <ListRow
            key={minute + '-' + task.id}
            className={'event-row ' + state}
            onClick={() => open(task)}
            leading={
              <>
                <time>{time(minute)}</time>
                <span className="event-icon">
                  <Icon size={17} />
                </span>
              </>
            }
            description={
              <>
                {task.title} <span className="task-id">#{task.id}</span>
              </>
            }
            trailing={
              <span className="event-owner">
                {task.role}
                <small>{model}</small>
              </span>
            }
          >
            <b>{label}</b>
            <span className="event-role">{task.role}</span>
          </ListRow>
        )
      })}
      {earlier > 0 && (
        <Button className="past-events" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
          {expanded ? 'Hide' : 'Show'} {earlier} earlier {earlier === 1 ? 'event' : 'events'}
          <ChevronDown size={16} />
        </Button>
      )}
    </div>
  )
}
