import { snapshotMinute, time } from '../../data/tasks'
import type { HistoryBucket } from '../../data/history'
import { Button } from '../ui/Button'
import { Card } from '../ui/Card'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '../ui/shadcn/Tooltip'

interface Props {
  buckets: HistoryBucket[]
  selected?: number
  select: (index: number | undefined) => void
}

const categories = { Running: 'Work', Done: 'Passed', Blocked: 'Failed', Queued: 'Queued' }

export function EventChart({ buckets, selected, select }: Props) {
  const maximum = Math.max(1, ...buckets.map(({ events }) => events.length))
  return (
    <Card className="event-chart">
      <header>
        <h2>Last 30 minutes</h2>
        {selected !== undefined && (
          <Button variant="link" onClick={() => select(undefined)}>
            Clear
          </Button>
        )}
      </header>
      <TooltipProvider>
        <div className="event-bars" role="group" aria-label="Filter events by time">
          {buckets.map(({ events, label }, index) => {
            const count = events.length
            const name = label + ' · ' + count + (count === 1 ? ' event' : ' events')
            return (
              <Tooltip key={label}>
                <TooltipTrigger asChild>
                  <Button
                    className="event-bar"
                    aria-pressed={selected === index}
                    aria-label={name}
                    disabled={!count && selected !== index}
                    onClick={() => select(index === selected ? undefined : index)}
                  >
                    <span className="event-stack" style={{ height: (100 * count) / maximum + '%' }}>
                      <small>{count}</small>
                      {events.map(({ state }, i) => (
                        <i className={state} key={i} />
                      ))}
                    </span>
                  </Button>
                </TooltipTrigger>
                <TooltipContent side="top">{name}</TooltipContent>
              </Tooltip>
            )
          })}
        </div>
      </TooltipProvider>
      <div className="event-scale">
        {[30, 15, 0].map((offset) => (
          <time key={offset}>{time(snapshotMinute - offset)}</time>
        ))}
      </div>
      <div className="event-key">
        {Object.entries(categories).map(
          ([state, label]) =>
            buckets.some(({ events }) => events.some((entry) => entry.state === state)) && (
              <span key={state} className={state}>
                <i />
                {label}
              </span>
            ),
        )}
      </div>
    </Card>
  )
}
