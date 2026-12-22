import { useState } from 'react'
import { ArrowRight } from 'lucide-react'
import { Card } from '../components/ui/Card'
import { Button } from '../components/ui/Button'
import { EmptyState } from '../components/ui/EmptyState'
import { states, type Status } from '../data/tasks'
import type { View } from './view'

const ticksPerTask = 5

export function Progress({ view }: { view: View }) {
  const [highlight, setHighlight] = useState<Status>()
  const { data, navigate } = view
  const milestone = data.milestones.find((m) => m.id === data.active)
  const tasks = data.tasks.filter((t) => t.milestone === data.active && t.status !== 'Dropped')
  if (!data.milestones.length && !data.tasks.length) {
    return (
      <Card className="release-panel">
        <EmptyState title="No milestones yet">
          <p>Ask the architect to create a plan on the host.</p>
          <Button variant="link" onClick={() => navigate('Tasks')}>
            View tasks <ArrowRight size={16} />
          </Button>
        </EmptyState>
      </Card>
    )
  }
  if (!milestone || !tasks.length) {
    const archived = milestone?.archived
    return (
      <Card className="release-panel">
        <EmptyState title={archived ? 'Milestone archived' : 'No active milestone'}>
          <p>
            {archived
              ? 'No tasks from this milestone are in the snapshot.'
              : 'Choose a milestone to see its tasks.'}
          </p>
          <Button variant="link" onClick={() => navigate('Tasks', 'All', '')}>
            {archived ? 'Show all tasks' : 'All milestones'} <ArrowRight size={16} />
          </Button>
        </EmptyState>
      </Card>
    )
  }
  const counts = states.map((state) => ({
    state,
    count: tasks.filter((t) => t.status === state).length,
  }))
  const segments = counts.flatMap(({ state, count }) => Array<Status>(count).fill(state))
  const done = counts[0].count
  const percent = Math.round((100 * done) / tasks.length)
  return (
    <Card className="release-panel progress">
      <header>
        <h2>
          {milestone.id} · {milestone.name}
        </h2>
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
            {done === tasks.length && <small>All tasks complete</small>}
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
