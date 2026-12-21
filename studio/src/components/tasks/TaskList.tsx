import { useState } from 'react'
import { ChevronDown, CircleCheck, Search } from 'lucide-react'
import type { Task } from '../../data/tasks'
import type { Studio } from '../../studio'
import { Button } from '../ui/Button'
import { EmptyState } from '../ui/EmptyState'
import { TaskRow } from './TaskRow'

interface Props {
  studio: Studio
  rows: Task[]
  collapseDone: boolean
  clear: () => void
}

export function TaskList({ studio, rows, collapseDone, clear }: Props) {
  const [expanded, setExpanded] = useState(false)
  const completed = collapseDone ? rows.filter((task) => task.status === 'Done') : []
  const visible = collapseDone ? rows.filter((task) => task.status !== 'Done') : rows

  if (!rows.length) {
    return (
      <EmptyState icon={<Search />} title="No matching tasks">
        <Button variant="link" onClick={clear}>
          Clear filters
        </Button>
      </EmptyState>
    )
  }

  return (
    <div className="task-list">
      <div className="task-columns" aria-hidden="true">
        <span>Task</span>
        <span>Agent</span>
        <span>Model</span>
        <span>Status</span>
      </div>
      {visible.map((task) => (
        <TaskRow key={task.id} task={task} studio={studio} />
      ))}
      {completed.length > 0 && (
        <>
          <Button
            className="completed-toggle"
            aria-expanded={expanded}
            aria-controls="completed-tasks"
            onClick={() => setExpanded(!expanded)}
          >
            <CircleCheck size={17} />
            {expanded ? 'Hide' : 'Show'} {completed.length} completed{' '}
            {completed.length === 1 ? 'task' : 'tasks'}
            <ChevronDown size={16} />
          </Button>
          <div id="completed-tasks" hidden={!expanded}>
            {expanded && completed.map((task) => <TaskRow key={task.id} task={task} studio={studio} />)}
          </div>
        </>
      )}
    </div>
  )
}
