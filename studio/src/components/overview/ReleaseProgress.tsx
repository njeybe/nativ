import { useState } from 'react'
import { ArrowRight } from 'lucide-react'
import { states, release, type Status } from '../../data/tasks'
import type { Studio } from '../../studio'
import { Button } from '../ui/Button'
import { Card } from '../ui/Card'

const ticksPerTask = 5

export function ReleaseProgress({ studio }: { studio: Studio }) {
  const [highlight, setHighlight] = useState<Status>()
  const { tasks, navigate } = studio
  const counts = states.map((state) => ({
    state,
    count: tasks.filter((task) => task.status === state).length,
  }))
  const segments = counts.flatMap(({ state, count }) => Array<Status>(count).fill(state))
  const done = counts[0].count
  const percent = tasks.length ? Math.round((100 * done) / tasks.length) : 0
  return (
    <Card className="release-panel">
      <header>
        <h2>Release {release}</h2>
        <Button variant="link" onClick={() => navigate('Tasks')}>
          <span className="release-link">All tasks</span>
          <span className="release-compact">
            {done} of {tasks.length} done <b>{percent}%</b>
          </span>
          <ArrowRight size={16} />
        </Button>
      </header>
      <div className="distribution">
        <div className="release-strip" aria-hidden>
          {segments.map((state, i) => (
            <i className={state} key={i} />
          ))}
        </div>
        <Button className="release-chart" onClick={() => navigate('Tasks')}>
          <svg viewBox="0 0 200 200" aria-hidden="true">
            {segments.map((state, i) => (
              <g className={state} key={i} opacity={highlight && state !== highlight ? 0.25 : 1}>
                {Array.from({ length: ticksPerTask }, (_, tick) => {
                  const angle = (360 * (i + (tick + 1) / (ticksPerTask + 1))) / segments.length
                  return <path key={tick} transform={`rotate(${angle} 100 100)`} d="M100 5v18" />
                })}
              </g>
            ))}
          </svg>
          <span className="release-amount">
            <strong>
              {percent}
              <span>%</span>
            </strong>
            <small>
              {done} of {tasks.length} done
            </small>
            <span className="sr-only">View all tasks</span>
          </span>
        </Button>
        <div className="totals">
          {counts.map(({ state, count }) => (
            <Button
              key={state}
              className={state}
              onClick={() => navigate('Tasks', state)}
              onMouseEnter={() => setHighlight(state)}
              onMouseLeave={() => setHighlight(undefined)}
              onFocus={() => setHighlight(state)}
              onBlur={() => setHighlight(undefined)}
            >
              <i /> {state} <b>{count}</b>
            </Button>
          ))}
        </div>
      </div>
    </Card>
  )
}
