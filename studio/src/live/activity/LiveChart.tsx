import { Button } from '../../components/ui/Button'
import { Card } from '../../components/ui/Card'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '../../components/ui/shadcn/Tooltip'
import { time } from '../summary'
import { INTERVAL, INTERVALS, tone, type Bucket } from './history'

interface Props {
  buckets: Bucket[]
  at: number
  selected?: number
  select: (index: number | undefined) => void
}

const categories = { Running: 'Work', Done: 'Passed', Blocked: 'Failed', Queued: 'Queued' }

export function LiveChart({ buckets, at, selected, select }: Props) {
  const maximum = Math.max(1, ...buckets.map(({ items }) => items.length))
  const ticks = [INTERVALS, INTERVALS / 2, 0].map((step) => at - step * INTERVAL)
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
          {buckets.map(({ items, start, end }, index) => {
            const count = items.length
            const range = time(start) + '–' + time(end)
            const name = range + ' · ' + count + (count === 1 ? ' event' : ' events')
            return (
              <Tooltip key={start}>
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
                      {items.map((item) => (
                        <i className={tone(item)} key={item.key} />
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
        {ticks.map((moment) => (
          <time key={moment} dateTime={new Date(moment).toISOString()}>
            {time(moment)}
          </time>
        ))}
      </div>
      <div className="event-key">
        {Object.entries(categories).map(
          ([state, label]) =>
            buckets.some(({ items }) => items.some((item) => tone(item) === state)) && (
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
