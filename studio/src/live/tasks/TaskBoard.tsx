import { ListRow } from '../../components/ui/ListRow'
import type { Work } from '../contract'
import type { View } from '../view'

type Props = {
  view: View
  rows: Work[]
}

export const noPlainName = 'No plain description yet'

const words: Record<Work['status'], string> = {
  Blocked: 'Paused',
  Running: 'In progress',
  Queued: 'Waiting',
  Done: 'Finished',
  Dropped: 'Dropped',
}

// Paused first, then in progress, waiting and finished, as the design lists them.
const rank: Record<Work['status'], number> = { Blocked: 0, Running: 1, Queued: 2, Done: 3, Dropped: 4 }

export function statusWords(task: Work) {
  if (task.status === 'Queued' && !task.waiting.length) return 'Not started'
  return words[task.status]
}

// Colour follows the words: coral for trouble, gold for waiting, teal for finished.
export function tone(text: string) {
  const tones: Record<string, string> = { Paused: 'coral', Waiting: 'gold', Finished: 'teal' }
  return tones[text] ?? 'neutral'
}

function expected(date: string) {
  const day = new Date(date + 'T00:00:00Z')
  return day.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' })
}

// The line under the name says what still fails, who is waiting, or what was delivered.
export function detailLine(task: Work) {
  if (task.status === 'Done') return task.outcomeResult ?? 'Work finished.'
  if (task.status === 'Blocked') return task.outcomeProblem ?? 'The problem is not written down yet.'
  if (task.status === 'Queued' && task.waiting.length) return 'Waiting on another task.'
  if (task.status === 'Running') return 'The team is working on this now.'
  return 'Not started yet.'
}

export function dateLine(task: Work) {
  if (task.status === 'Done') return undefined
  return task.outcomeExpectedAt ? 'Expected ' + expected(task.outcomeExpectedAt) + '.' : 'No finish date yet.'
}

function Row({ task, view }: { task: Work; view: View }) {
  const date = dateLine(task)
  return (
    <li className="task-entry">
      <ListRow
        className="task-row"
        onClick={() => view.open({ kind: 'task', id: task.id })}
        description={
          <>
            {detailLine(task)}
            {date && <span className="task-date"> {date}</span>}
          </>
        }
        trailing={
          <span className="task-state" data-tone={tone(statusWords(task))}>
            {statusWords(task)}
          </span>
        }
      >
        <b>{task.outcomeTitle ?? noPlainName}</b>
      </ListRow>
    </li>
  )
}

export function TaskBoard({ view, rows }: Props) {
  const sorted = [...rows].sort((a, b) => rank[a.status] - rank[b.status])
  return (
    <ul className="task-list">
      {sorted.map((task) => (
        <Row key={task.id} task={task} view={view} />
      ))}
    </ul>
  )
}
