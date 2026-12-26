import { useEffect, useState } from 'react'
import { z } from 'zod'
import { ChevronRight } from 'lucide-react'
import { Button } from '../../components/ui/Button'
import { Card } from '../../components/ui/Card'
import { ChoiceGroup } from '../../components/ui/ChoiceGroup'
import { Dialog } from '../../components/ui/Dialog'
import { EmptyState } from '../../components/ui/EmptyState'
import { Notice } from '../../components/ui/Notice'
import { Skeleton } from '../../components/ui/Skeleton'
import { ApiError, api } from '../client'
import { stamp, time } from '../summary'
import { sameDay } from './history'
import type { View } from '../view'
import { UNWRITTEN_TEXT } from './Updates'

const lostReply = 'Reply lost. Check the latest state before trying again.'

// A refusal says why; any other failure may still have happened on the host.
function writeFailure(error: unknown) {
  if (error instanceof ApiError && error.status < 500) return error.message
  return lostReply
}

const entrySchema = z.object({
  id: z.string(),
  at: z.string(),
  kind: z.string(),
  ref: z.string(),
  summary: z.string(),
  decision: z.string(),
  taskId: z.string().nullish(),
  reason: z.string().nullish(),
  note: z.string().nullish(),
  seenAt: z.string().nullish(),
  undo: z.object({
    status: z.string(),
    restores: z.string().nullish(),
    undoneAt: z.string().nullish(),
  }),
})
const digestSchema = z.object({
  ok: z.literal(true),
  entries: z.array(entrySchema),
  unread: z.number(),
})
const undoSchema = z.object({ ok: z.literal(true), entry: entrySchema, message: z.string() })
type Entry = z.infer<typeof entrySchema>

const kindWords = new Map([
  ['lesson', 'A lesson for future work'],
  ['plan_change', 'A change to the plan'],
  ['style', 'A code style rule'],
  ['escalation', 'A question the team answered'],
  ['task_add', 'A new task'],
])
const decisionWords = new Map([
  ['approved', 'Approved'],
  ['rejected', 'Declined'],
  ['applied', 'Applied'],
])
const scopes = ['Since last look', 'All'] as const
type Scope = (typeof scopes)[number]

interface Loaded {
  attempt: number
  entries: Entry[]
  unread: number
}

// Today shows the time, yesterday its name, and older dates the day and month.
function dayWord(at: number, now: number) {
  if (sameDay(at, now)) return time(at)
  if (sameDay(at, now - 24 * 60 * 60 * 1000)) return 'Yesterday'
  return new Date(at).toLocaleDateString('en-GB', { day: 'numeric', month: 'long' })
}

function matches(entry: Entry, query: string) {
  const text = [kindWords.get(entry.kind), entry.reason, entry.note, entry.summary, entry.ref]
  return text.join(' ').toLowerCase().includes(query.trim().toLowerCase())
}

interface Props {
  view: View
  query: string
  setQuery: (query: string) => void
}

export function PastDecisions({ view, query, setQuery }: Props) {
  const { data, offline } = view
  const [scope, setScope] = useState<Scope>('Since last look')
  const [attempt, setAttempt] = useState(0)
  const [loaded, setLoaded] = useState<Loaded>()
  const [loadFailed, setLoadFailed] = useState<number>()
  const [busy, setBusy] = useState(false)
  const [seenFailure, setSeenFailure] = useState<string>()
  const [asking, setAsking] = useState<Entry>()
  const [undoing, setUndoing] = useState(false)
  const [undoFailure, setUndoFailure] = useState<string>()

  useEffect(() => {
    if (offline) return
    let current = true
    api('digest')
      .then((reply) => digestSchema.parse(reply))
      .then(
        (digest) => {
          if (current) setLoaded({ attempt, entries: digest.entries, unread: digest.unread })
        },
        () => {
          if (current) setLoadFailed(attempt)
        },
      )
    return () => {
      current = false
    }
  }, [attempt, offline])

  // A reload after a write shows the list again only when it answers the current attempt.
  const ready = loaded?.attempt === attempt ? loaded : undefined
  const failed = loadFailed === attempt

  async function markSeen() {
    setBusy(true)
    setSeenFailure(undefined)
    try {
      await api('digest/seen', 'POST', { ids: 'all' })
      setAttempt((value) => value + 1)
    } catch (error) {
      setSeenFailure(writeFailure(error))
      setAttempt((value) => value + 1)
    } finally {
      setBusy(false)
    }
  }

  async function undo(entry: Entry) {
    setUndoing(true)
    setUndoFailure(undefined)
    try {
      const reply = undoSchema.parse(await api('digest/undo', 'POST', { id: entry.id }))
      setLoaded((previous) => {
        if (!previous) return previous
        const entries = previous.entries.map((item) => (item.id === entry.id ? reply.entry : item))
        return { ...previous, entries }
      })
      setAsking(undefined)
    } catch (error) {
      setUndoFailure(writeFailure(error))
      setAttempt((value) => value + 1)
    } finally {
      setUndoing(false)
    }
  }

  const entries = ready?.entries ?? []
  const shown = entries.filter((entry) => (scope === 'All' || !entry.seenAt) && matches(entry, query))
  const unread = ready?.unread ?? 0

  return (
    <Card className="activity-card">
      <div className="activity-intro">
        <small>{unread ? `${unread} new since your last look` : 'Decisions by the team and agents'}</small>
        <h2>Past decisions</h2>
      </div>
      <div className="decision-controls">
        <ChoiceGroup
          label="Show decisions"
          options={scopes}
          value={scope}
          onChange={setScope}
          disabled={offline}
          compact
        />
        <Button className="pill" disabled={offline || busy || !unread} onClick={markSeen}>
          Mark all as seen
        </Button>
      </div>
      {seenFailure && <Notice error>{seenFailure}</Notice>}
      {offline && !ready && (
        <Notice>Decisions are not saved in this browser. Reconnect to read them.</Notice>
      )}
      {!offline && failed && (
        <Notice error>
          Decisions couldn’t be loaded.{' '}
          <Button variant="link" onClick={() => setAttempt((value) => value + 1)}>
            Try again
          </Button>
        </Notice>
      )}
      {!offline && !ready && !failed && <Skeleton label="Loading decisions" rows={3} />}
      {ready &&
        (shown.length ? (
          shown.map((entry) => (
            <DecisionRow
              key={entry.id}
              entry={entry}
              now={data.at}
              disabled={offline || undoing}
              onUndo={() => {
                setUndoFailure(undefined)
                setAsking(entry)
              }}
            />
          ))
        ) : (
          <Empty
            total={entries.length}
            query={query}
            setQuery={setQuery}
            onShowAll={() => setScope('All')}
          />
        ))}
      {asking && (
        <UndoConfirm
          busy={undoing}
          failure={undoFailure}
          onCancel={() => setAsking(undefined)}
          onConfirm={() => undo(asking)}
        />
      )}
    </Card>
  )
}

function Empty({
  total,
  query,
  setQuery,
  onShowAll,
}: {
  total: number
  query: string
  setQuery: (query: string) => void
  onShowAll: () => void
}) {
  if (!total) {
    return (
      <EmptyState title="No decisions yet">
        <p>Decisions by the team and agents will appear here.</p>
      </EmptyState>
    )
  }
  if (query) {
    return (
      <EmptyState title="No matching decisions">
        <p>Try another search or clear it.</p>
        <Button variant="link" onClick={() => setQuery('')}>
          Clear search
        </Button>
      </EmptyState>
    )
  }
  return (
    <EmptyState title="Nothing new since your last look">
      <Button variant="link" onClick={onShowAll}>
        Show all decisions
      </Button>
    </EmptyState>
  )
}

interface RowProps {
  entry: Entry
  now: number
  disabled: boolean
  onUndo: () => void
}

function DecisionRow({ entry, now, disabled, onUndo }: RowProps) {
  // The owner's own words for the decision come first; the kind is the fallback.
  const title = entry.note || entry.reason || kindWords.get(entry.kind) || UNWRITTEN_TEXT
  const decided = decisionWords.get(entry.decision) ?? 'Decision recorded'
  const when = dayWord(Date.parse(entry.at), now)
  const { status, undoneAt } = entry.undo
  return (
    <article className="decision-row">
      <div className="decision-main">
        <b>{title}</b>
        <small>
          {decided} · {when}
        </small>
      </div>
      <div className="decision-undo">
        {status === 'available' && (
          <>
            <Button className="pill" disabled={disabled} onClick={onUndo}>
              Undo
            </Button>
            <small>Undo reverses this decision.</small>
          </>
        )}
        {status === 'undone' && (
          <span className="status-word ok">
            Undone{undoneAt ? ' · ' + stamp(Date.parse(undoneAt)) : ''}
          </span>
        )}
        {status === 'unavailable' && <span className="status-word">Can’t be undone</span>}
        {status === 'expired' && <span className="status-word">The time to undo has passed</span>}
      </div>
      <details className="technical">
        <summary>
          Technical details
          <ChevronRight size={16} />
        </summary>
        <dl>
          <dt>Record</dt>
          <dd>{entry.ref}</dd>
          <dt>Task</dt>
          <dd>{entry.taskId ?? 'Not linked to a task'}</dd>
          <dt>Summary</dt>
          <dd>{entry.summary}</dd>
        </dl>
      </details>
    </article>
  )
}

interface ConfirmProps {
  busy: boolean
  failure?: string
  onCancel: () => void
  onConfirm: () => void
}

// Cancel comes first so the dialog opens on it and a stray Enter does nothing.
function UndoConfirm({ busy, failure, onCancel, onConfirm }: ConfirmProps) {
  return (
    <Dialog label="Undo this decision?" onClose={onCancel}>
      <div className="undo-confirm">
        <h2>Undo this decision?</h2>
        <p>Undo reverses this decision.</p>
        {failure && <Notice error>{failure}</Notice>}
        <div className="undo-actions">
          <Button variant="secondary" disabled={busy} onClick={onCancel}>
            Cancel
          </Button>
          <Button variant="primary" loading={busy} onClick={onConfirm}>
            Undo decision
          </Button>
        </div>
      </div>
    </Dialog>
  )
}
