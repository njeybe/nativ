import { ArrowRight, CircleCheck, Diamond } from 'lucide-react'
import { snapshotMinute, time, type Task } from '../../data/tasks'
import type { Studio } from '../../studio'
import { Button } from '../ui/Button'
import { EmptyState } from '../ui/EmptyState'
import { TooltipProvider } from '../ui/shadcn/Tooltip'
import { TimelineRow } from './TimelineRow'

interface Props {
  tasks: Task[]
  studio: Studio
  minutes: number
}

export function RunTimeline({ tasks, studio, minutes }: Props) {
  if (!tasks.length) {
    return (
      <EmptyState
        icon={<CircleCheck size={30} />}
        title={studio.complete ? 'All tasks complete' : 'No agents running'}
      >
        <Button
          variant="link"
          onClick={() => studio.navigate('Tasks', studio.complete ? 'Done' : 'All')}
        >
          {studio.complete ? 'See completed tasks' : 'View tasks'} <ArrowRight size={16} />
        </Button>
      </EmptyState>
    )
  }
  const start = snapshotMinute - minutes
  const intervals = minutes === 10 ? 2 : 3
  const ticks = Array.from({ length: intervals + 1 }, (_, i) => start + i * (minutes / intervals))
  return (
    <div className="run-timeline">
      <span className="sr-only">
        Run activity from {time(start)} to {time(snapshotMinute)}
      </span>
      <div className="time-axis" aria-hidden="true">
        <span>Agent and task</span>
        <div>
          {ticks.map((minute) => (
            <time key={minute}>{time(minute)}</time>
          ))}
        </div>
        <span>Status</span>
      </div>
      <TooltipProvider>
        {tasks.map((task) => (
          <TimelineRow key={task.id} task={task} start={start} ticks={ticks} open={studio.open} />
        ))}
      </TooltipProvider>
      <footer className="time-key">
        <span>
          <i className="work" />
          Working
        </span>
        <span>
          <i className="check" />
          Checking
        </span>
        <span>
          <Diamond aria-hidden="true" size={13} fill="currentColor" />
          Failed check
        </span>
      </footer>
    </div>
  )
}
