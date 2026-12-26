import { ArrowRight, ChevronRight } from 'lucide-react'
import { Button } from '../../components/ui/Button'
import { EmptyState } from '../../components/ui/EmptyState'
import { verdictLabel } from '../LiveActivity'
import type { Work } from '../contract'
import { time } from '../summary'
import type { View } from '../view'

const shownRows = 2
const UNWRITTEN_TITLE = 'The team has not written this in plain words yet.'

// The plain words the team wrote about the work; the task id and technical title never show.
function plainWords(task: Work | undefined) {
  return task?.outcomeResult || task?.outcomeProblem || task?.outcomeTitle || undefined
}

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
        const words = plainWords(task)
        return (
          <Button
            key={entry.at + '-' + entry.label}
            className="activity-row"
            onClick={() => (task ? open({ kind: 'task', id: task.id }) : navigate('Activity'))}
          >
            <span className="activity-text">
              <b>{words ?? entry.label}</b>
              <small>{words ? entry.label : UNWRITTEN_TITLE}</small>
            </span>
            <span className="activity-end">
              <time dateTime={new Date(entry.at).toISOString()}>{time(entry.at)}</time>
              <ChevronRight size={18} />
            </span>
          </Button>
        )
      })}
      {!recent.length && <EmptyState title="No recent activity" />}
    </section>
  )
}
