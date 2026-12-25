import { useState } from 'react'
import { ArrowRight } from 'lucide-react'
import { Card } from '../components/ui/Card'
import { Button } from '../components/ui/Button'
import { EmptyState } from '../components/ui/EmptyState'
import { states, type Status } from '../statuses'
import type { View } from './view'

const totalTicks = 80
const gapDegrees = 4

// Splits the ring ticks by task count: each used status gets one, the rest by largest remainder.
function splitTicks(counts: number[]) {
  const total = counts.reduce((sum, c) => sum + c, 0)
  const used = counts.filter((c) => c > 0).length
  const spare = totalTicks - used
  const shares = counts.map((c) => (c * spare) / total)
  const ticks = counts.map((c, i) => (c > 0 ? 1 + Math.floor(shares[i]) : 0))
  let left = totalTicks - ticks.reduce((sum, t) => sum + t, 0)
  const order = counts
    .map((c, i) => ({ i, c, rest: shares[i] - Math.floor(shares[i]) }))
    .filter((x) => x.c > 0)
    .sort((a, b) => b.rest - a.rest)
  for (const { i } of order) {
    if (left <= 0) break
    ticks[i] += 1
    left -= 1
  }
  return ticks
}

function ringAngles(counts: number[]) {
  const ticks = splitTicks(counts)
  const groups = ticks.filter((t) => t > 0).length
  const step = (360 - gapDegrees * groups) / totalTicks
  return ticks.map((count, index) => {
    const before = ticks.slice(0, index)
    const start = before.reduce((sum, t) => sum + t, 0) * step
    const gaps = before.filter((t) => t > 0).length * gapDegrees
    return Array.from({ length: count }, (_, k) => start + gaps + (k + 0.5) * step)
  })
}

export function Progress({ view }: { view: View }) {
  const [highlight, setHighlight] = useState<Status>()
  const { data, navigate } = view
  const milestone = data.milestones.find((m) => m.id === data.active)
  const tasks = data.tasks.filter((t) => t.milestone === data.active && t.status !== 'Dropped')
  if (!data.milestones.length && !data.tasks.length) {
    return (
      <Card className="release-panel">
        <EmptyState title="No milestones yet">
          <p>Ask the architect to create a plan in the terminal.</p>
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
  const angles = ringAngles(counts.map((c) => c.count))
  const done = counts[0].count
  const percent = Math.round((100 * done) / tasks.length)
  return (
    <Card className="release-panel progress">
      <header>
        <h2>
          {milestone.id} · {milestone.name}
        </h2>
        <Button variant="link" aria-label="All tasks" onClick={() => navigate('Tasks')}>
          <span className="release-link">All tasks</span>
          <ArrowRight size={16} />
        </Button>
        <p className="release-compact">
          <span>
            {done} of {tasks.length} done
          </span>
          <b>{percent}%</b>
        </p>
      </header>
      <div className="distribution">
        <div className="release-strip" aria-hidden>
          {segments.map((state, i) => (
            <i className={state} key={i} />
          ))}
        </div>
        <Button className="release-chart" onClick={() => navigate('Tasks')}>
          <svg viewBox="0 0 200 200" aria-hidden="true">
            {angles.map((list, index) => {
              const state = counts[index].state
              return (
                <g className={state} key={state} opacity={highlight && state !== highlight ? 0.25 : 1}>
                  {list.map((angle) => (
                    <path key={angle} transform={`rotate(${angle} 100 100)`} d="M100 5v18" />
                  ))}
                </g>
              )
            })}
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
