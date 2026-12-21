import { ChevronRight } from 'lucide-react'
import { Card } from '../components/ui/Card'
import { Button } from '../components/ui/Button'
import { states } from '../data/tasks'
import type { View } from './view'

export function Progress({ view }: { view: View }) {
  const { data, navigate } = view
  const milestone = data.milestones.find((m) => m.id === data.active)
  const tasks = data.tasks.filter((t) => t.milestone === data.active && t.status !== 'Dropped')
  const counts = states.map((state) => ({ state, n: tasks.filter((t) => t.status === state).length }))
  const done = counts[0].n
  return (
    <Card className="progress">
      <Button className="milestone-title" onClick={() => navigate('Tasks')}>
        <span className="grow">
          <small>{milestone ? 'Milestone ' + milestone.id : 'Milestones'}</small>
          <b>{milestone?.name ?? 'No milestone yet'}</b>
        </span>
        {tasks.length > 0 && <strong>{Math.round((done * 100) / tasks.length)}%</strong>}
        <ChevronRight size={18} />
      </Button>
      {tasks.length > 0 ? (
        <>
          <div className="segments" aria-hidden="true">
            {counts
              .filter((c) => c.n)
              .map((c) => (
                <i key={c.state} className={c.state} style={{ flex: c.n }} />
              ))}
          </div>
          <div className="totals">
            {counts.map((c) => (
              <Button key={c.state} className={c.state} onClick={() => navigate('Tasks', c.state)}>
                <i />
                <b>{c.n}</b>
                {c.state}
              </Button>
            ))}
          </div>
          <small>
            {done} of {tasks.length} tasks complete
          </small>
        </>
      ) : (
        <p>{milestone?.archived ? 'Milestone archived.' : 'No planned tasks yet.'}</p>
      )}
    </Card>
  )
}
