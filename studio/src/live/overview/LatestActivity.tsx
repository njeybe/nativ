import { ArrowRight } from 'lucide-react'
import { Button } from '../../components/ui/Button'
import { EmptyState } from '../../components/ui/EmptyState'
import { ListRow } from '../../components/ui/ListRow'
import { verdictLabel } from '../LiveActivity'
import { time } from '../summary'
import type { View } from '../view'

const shownRows = 2

export function LatestActivity({ view }: { view: View }) {
  const { data, navigate, open } = view
  const verdicts = data.verdicts.map((v) => ({ at: v.at, task: v.task, label: verdictLabel(v) }))
  const events = data.events.map((e) => ({ at: e.at, task: e.task, label: e.label }))
  const recent = [...events, ...verdicts].sort((a, b) => b.at - a.at).slice(0, shownRows)
  return (
    <section className="latest-activity">
      <header>
        <h2>Latest activity</h2>
        <Button variant="link" onClick={() => navigate('Activity')}>
          View all <ArrowRight size={16} />
        </Button>
      </header>
      {recent.map((entry) => {
        const task = data.tasks.find((t) => t.id === entry.task)
        const at = <time dateTime={new Date(entry.at).toISOString()}>{time(entry.at)}</time>
        return (
          <ListRow
            key={entry.at + '-' + entry.label}
            trailing={at}
            description={task?.outcomeTitle ?? undefined}
            onClick={() => (task ? open({ kind: 'task', id: task.id }) : navigate('Activity'))}
          >
            {entry.label}
          </ListRow>
        )
      })}
      {!recent.length && <EmptyState title="No recent activity" />}
    </section>
  )
}
