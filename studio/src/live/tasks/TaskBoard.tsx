import { useState } from 'react'
import { ChevronDown, CircleCheck } from 'lucide-react'
import { Status } from '../../components/Status'
import { Button } from '../../components/ui/Button'
import { ListRow } from '../../components/ui/ListRow'
import type { Work } from '../contract'
import { RoleMark } from '../RoleMark'
import { label } from '../summary'
import type { View } from '../view'

type Props = {
  view: View
  rows: Work[]
  models: (task: Work) => string
  collapseDone: boolean
}

const open = ['Blocked', 'Running', 'Queued', 'Dropped']

function detail(task: Work, view: View) {
  if (task.reason) return task.reason
  if (task.waiting.length) return 'Waiting on ' + task.waiting.join(', ')
  if (task.status !== 'Running') return undefined
  const lane = view.data.lanes.find((item) => item.task === task.id)
  return lane ? lane.step : 'No run reported'
}

function Row({ task, view, models }: { task: Work; view: View; models: Props['models'] }) {
  const missing = task.status === 'Queued' ? 'Provider default' : 'Model not reported'
  return (
    <ListRow
      className="task-row"
      onClick={() => view.open({ kind: 'task', id: task.id })}
      description={detail(task, view)}
      trailing={
        <>
          <span className="task-role">
            <RoleMark role={task.role} />
            {label(task.role)}
          </span>
          <span className="task-model">{models(task) || missing}</span>
          <span className="task-status">
            {task.status === 'Dropped' ? <small>Dropped</small> : <Status state={task.status} />}
          </span>
        </>
      }
    >
      <b>{task.title}</b> <span className="task-id">{task.id}</span>
    </ListRow>
  )
}

export function TaskBoard({ view, rows, models, collapseDone }: Props) {
  const [expanded, setExpanded] = useState(false)
  const active = open.flatMap((status) => rows.filter((task) => task.status === status))
  const done = rows.filter((task) => task.status === 'Done')
  const shown = collapseDone ? active : [...active, ...done]
  const row = (task: Work) => <Row key={task.id} task={task} view={view} models={models} />

  return (
    <div className="task-list">
      <div className="task-columns" aria-hidden="true">
        <span>Task</span>
        <span>Agent</span>
        <span>Model</span>
        <span>Status</span>
      </div>
      {shown.map(row)}
      {collapseDone && done.length > 0 && (
        <>
          <Button
            className="completed-toggle"
            aria-expanded={expanded}
            aria-controls="completed-tasks"
            onClick={() => setExpanded(!expanded)}
          >
            <CircleCheck size={17} />
            {expanded ? 'Hide' : 'Show'} {done.length} completed {done.length === 1 ? 'task' : 'tasks'}
            <ChevronDown size={16} />
          </Button>
          <div id="completed-tasks" hidden={!expanded}>
            {expanded && done.map(row)}
          </div>
        </>
      )}
    </div>
  )
}
