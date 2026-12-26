import { Button } from '../../components/ui/Button'
import { Card } from '../../components/ui/Card'
import { EmptyState } from '../../components/ui/EmptyState'
import { ListRow } from '../../components/ui/ListRow'
import type { Snapshot, Work } from '../contract'
import { stamp, time } from '../summary'
import type { Panel, View } from '../view'
import { mergeHistory, sameDay, type Item } from './history'

export const UNWRITTEN_TEXT = 'The team has not written this in plain words yet.'

// Event labels Core emits, in owner words. A label not listed here has no plain wording.
const plainWords = new Map([
  ['Checks passed', 'Checks passed'],
  ['Check failed', 'A check did not pass'],
  ['Task started', 'Work started'],
  ['Task completed', 'Work finished'],
  ['Task blocked', 'Work is blocked'],
  ['Escalated for review', 'Sent to the team for a decision'],
  ['Returned to queue', 'Work went back to the queue'],
  ['Run started', 'A work session started'],
  ['Run finished', 'A work session finished'],
  ['Run stopped', 'A work session stopped'],
  ['Checking work', 'Work is being checked'],
  ['Agent started', 'An agent started'],
  ['Agent stopped', 'An agent stopped'],
  ['Attempt started', 'A new try started'],
  ['Waiting for capacity', 'Waiting for capacity'],
  ['Decision recorded', 'A decision was recorded'],
  ['Retrying', 'Trying again'],
])

interface Update {
  key: string
  at: number
  // The plain result, problem or name of the work, when the team wrote one.
  plain: string | null
  // What happened, in owner words, or null when the label has no wording.
  happened: string | null
  panel?: Panel
}

function happenedText(item: Item) {
  if (item.label.startsWith('Criterion ')) return item.failed ? 'A check did not pass' : 'A check passed'
  return plainWords.get(item.label) ?? null
}

function plainText(task: Work | undefined, failed: boolean) {
  if (!task) return null
  return (failed ? task.outcomeProblem : task.outcomeResult) ?? task.outcomeTitle ?? null
}

// Events and checks from the records, newest first, worded for an owner.
function updatesFrom(data: Snapshot): Update[] {
  return mergeHistory(data).map((item) => {
    const task = data.tasks.find((candidate) => candidate.id === item.task)
    const panel: Panel | undefined = task
      ? { kind: 'task', id: task.id }
      : item.run
        ? { kind: 'lane', id: item.run }
        : undefined
    return {
      key: item.key,
      at: item.at,
      plain: plainText(task, item.failed),
      happened: happenedText(item),
      panel,
    }
  })
}

function textOf(update: Update) {
  return [update.plain, update.happened].filter(Boolean).join(' ')
}

function dayWord(at: number, now: number) {
  if (sameDay(at, now)) return time(at)
  if (sameDay(at, now - 24 * 60 * 60 * 1000)) return 'Yesterday'
  return stamp(at)
}

interface Props {
  view: View
  query: string
  setQuery: (query: string) => void
}

export function Updates({ view, query, setQuery }: Props) {
  const { data, open } = view
  const all = updatesFrom(data)
  const shown = all.filter((update) => textOf(update).toLowerCase().includes(query.trim().toLowerCase()))
  const today = new Date(data.at).toLocaleDateString('en-GB', { day: 'numeric', month: 'long' })

  return (
    <Card className="activity-card">
      <div className="activity-intro">
        <small>
          {data.project} · {today}
        </small>
        <h2>Recent updates</h2>
      </div>
      {shown.length ? (
        shown.map((update) => (
          <UpdateRow
            key={update.key}
            update={update}
            now={data.at}
            onOpen={update.panel ? () => open(update.panel!) : undefined}
          />
        ))
      ) : all.length ? (
        <EmptyState title="No matching updates">
          <p>Try another search or clear it.</p>
          <Button variant="link" onClick={() => setQuery('')}>
            Clear search
          </Button>
        </EmptyState>
      ) : (
        <EmptyState title="No updates yet">
          <p>New updates will appear here.</p>
        </EmptyState>
      )}
    </Card>
  )
}

interface RowProps {
  update: Update
  now: number
  onOpen?: () => void
}

function UpdateRow({ update, now, onOpen }: RowProps) {
  // The title is the plain result when one is written; otherwise it is what happened.
  const title = update.plain ?? update.happened ?? UNWRITTEN_TEXT
  const second = update.plain ? update.happened : update.happened && UNWRITTEN_TEXT
  const moment = (
    <time dateTime={new Date(update.at).toISOString()}>{dayWord(update.at, now)}</time>
  )
  const text = (
    <>
      <b>{title}</b>
      {second && <small>{second}</small>}
    </>
  )
  if (!onOpen) {
    return (
      <div className="update-row">
        <span className="grow">{text}</span>
        {moment}
      </div>
    )
  }
  return (
    <ListRow className="update-row" onClick={onOpen} trailing={moment}>
      {text}
    </ListRow>
  )
}
