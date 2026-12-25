import { ArrowRight, ChevronRight, Clock3 } from 'lucide-react'
import { snapshotMinute, time, timeline, type Step } from '../../data/tasks'
import type { Studio } from '../../studio'
import { AgentIdentity } from '../AgentIdentity'
import { Button } from '../ui/Button'
import { Card } from '../ui/Card'
import { EmptyState } from '../ui/EmptyState'
import { TooltipProvider, Tooltip, TooltipTrigger, TooltipContent } from '../ui/shadcn/Tooltip'

const windowMinutes = 10

// Four ticks per minute. Both tracks share the same time scale, including idle time.
function RunTrack({ steps }: { steps: Step[] }) {
  return (
    <span className="run-track" aria-hidden="true">
      {Array.from({ length: windowMinutes * 4 }, (_, i) => {
        const minute = snapshotMinute - windowMinutes + i / 4
        const phase = steps.findLast(([start]) => start <= minute)?.[2]
        return <i key={i} data-step={phase} />
      })}
    </span>
  )
}

export function ActiveAgents({ studio }: { studio: Studio }) {
  const active = studio.tasks.filter((task) => task.status === 'Running')
  return (
    <Card className="agent-panel">
      <header>
        <h2>
          {studio.offline ? 'Last known runs' : 'Active agents'}
          <span className="agent-count">{active.length}</span>
        </h2>
        <Button variant="link" onClick={() => studio.navigate('Agents')}>
          All agents <ArrowRight size={16} />
        </Button>
      </header>
      <TooltipProvider>
        {active.map((task) => {
          const steps = timeline[task.id] ?? []
          const latest = steps.at(-1)
          return (
            <Tooltip key={task.id}>
              <TooltipTrigger asChild>
                <Button className="brief" onClick={() => studio.open(task)}>
                  <AgentIdentity task={task} />
                  {latest && (
                    <span className="elapsed">
                      <Clock3 size={14} />
                      <time>{snapshotMinute - steps[0][0]} min</time>
                    </span>
                  )}
                  <ChevronRight className="row-arrow" size={17} />
                  {latest && (
                    <span className="phase-line">
                      <RunTrack steps={steps} />
                      <span className="phase-text" data-step={latest[2]}>
                        {latest[1]}
                      </span>
                    </span>
                  )}
                </Button>
              </TooltipTrigger>
              {latest && (
                <TooltipContent side="bottom" align="start" collisionPadding={12}>
                  <strong>Last {windowMinutes} minutes</strong>
                  {steps.map(([minute, label]) => (
                    <div key={minute}>
                      {time(minute)} · {label}
                    </div>
                  ))}
                </TooltipContent>
              )}
            </Tooltip>
          )
        })}
      </TooltipProvider>
      {!active.length && (
        <EmptyState title="No agents running">
          <Button variant="link" onClick={() => studio.navigate('Tasks', 'Done')}>
            Review completed tasks <ArrowRight size={16} />
          </Button>
        </EmptyState>
      )}
    </Card>
  )
}
