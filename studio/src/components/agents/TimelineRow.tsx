import { ChevronRight, Diamond } from 'lucide-react'
import { snapshotMinute, time, timeline, type Step, type Task } from '../../data/tasks'
import { AgentIdentity } from '../AgentIdentity'
import { Status } from '../Status'
import { Button } from '../ui/Button'
import { Tooltip, TooltipContent, TooltipTrigger } from '../ui/shadcn/Tooltip'

interface Props {
  task: Task
  start: number
  ticks: number[]
  open: (task: Task) => void
}

// Work occupies an interval. A failed check only records the instant it failed.
function phases(steps: Step[], start: number) {
  const percent = (minute: number) => (100 * (minute - start)) / (snapshotMinute - start)
  return steps.map(([minute, label, type], index) => {
    if (minute > snapshotMinute) return null
    if (type === 'fail') {
      return minute < start ? null : (
        <Diamond
          key={label}
          size={18}
          fill="currentColor"
          className="failure-point"
          style={{ left: percent(minute) + '%' }}
        />
      )
    }
    const end = steps[index + 1]?.[0] ?? snapshotMinute
    const from = Math.max(minute, start)
    if (end <= from) return null
    return (
      <i
        key={label}
        className={'time-band ' + type}
        style={{ left: percent(from) + '%', right: 100 - percent(end) + '%' }}
      />
    )
  })
}

export function TimelineRow({ task, start, ticks, open }: Props) {
  const steps = timeline[task.id] ?? []
  const latest = steps.at(-1)
  const visibleSteps = steps.filter(([minute]) => minute >= start)
  const failures = visibleSteps.filter(([, , type]) => type === 'fail').length
  const elapsed = steps.length ? snapshotMinute - steps[0][0] + ' min' : ''
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button className="timeline-row" onClick={() => open(task)}>
          <span className="run-identity">
            <AgentIdentity task={task} />
          </span>
          <span className="time-plot" aria-hidden="true">
            <span className="time-grid">
              {ticks.map((minute) => (
                <i key={minute} />
              ))}
            </span>
            <span className="time-lane">{phases(steps, start)}</span>
          </span>
          <span className="run-result">
            <Status state={task.status} />
            <small>{failures ? failures + (failures === 1 ? ' failure' : ' failures') : elapsed}</small>
          </span>
          <ChevronRight size={17} className="row-arrow" />
          {latest && (
            <span className="last-action">
              <time>{time(latest[0])}</time> {latest[1]}
            </span>
          )}
        </Button>
      </TooltipTrigger>
      {latest && (
        <TooltipContent side="bottom" sideOffset={-5} collisionPadding={8}>
          <strong>
            {task.role} · #{task.id}
          </strong>
          {visibleSteps.map(([minute, label]) => (
            <div key={minute}>
              {time(minute)} · {label}
            </div>
          ))}
        </TooltipContent>
      )}
    </Tooltip>
  )
}
