import { useCallback, useEffect, useState } from 'react'
import { z } from 'zod'
import { Card } from '../../components/ui/Card'
import { Dialog } from '../../components/ui/Dialog'
import { Notice } from '../../components/ui/Notice'
import { Select } from '../../components/ui/Select'
import { Switch } from '../../components/ui/Switch'
import { Button } from '../../components/ui/Button'
import { ApiError, api } from '../client'
import type { Snapshot } from '../contract'
import { useDetail } from '../RunLog'
import { type JobStatus, useJob } from '../useJob'
import { goTo } from '../view'
import { stamp } from '../summary'
import { offlineText, unconfirmedOf, unconfirmedWords } from './job-texts'
import './benchmarks.css'

interface Props {
  data: Snapshot
  owner: boolean
  offline: boolean
}

type Threshold = 'safe_contracts_only' | 'all_non_destructive'

interface Waiting {
  id: string
  summary: string
  taskName: string | null
  needsPerson: boolean
}

interface TriageStatus {
  autoTriageEnabled: boolean
  riskThreshold: Threshold
  stats: { totalEvaluated: number; autoResolved: number; escalatedToHuman: number }
  waiting: Waiting[]
}

const writeLost = unconfirmedWords.lost.text
const verdict = z.object({ classification: z.enum(['AUTO_RESOLVE', 'REQUIRE_HUMAN_DECISION']) })

// Triage settings and what Studio has checked so far, read from Core's triage status.
export function Triage({ data, owner, offline }: Props) {
  const live = owner && !offline
  const loaded = useDetail<TriageStatus>(live ? 'triage/status' : undefined, 'triage settings')
  const [latest, setLatest] = useState<TriageStatus>()
  const [reloadFailed, setReloadFailed] = useState(false)

  // Reads the status again after a lost or unknown run; the waiting list stays on screen.
  const reload = useCallback(async () => {
    try {
      setLatest((await api('triage/status')) as TriageStatus)
      setReloadFailed(false)
    } catch {
      setReloadFailed(true)
    }
  }, [])

  if (!owner) {
    return <Notice>Read-only. To see triage, run nativ studio in a terminal.</Notice>
  }
  if (offline) {
    return (
      <Notice error>
        {offlineText} Showing the last update from {stamp(data.at)}. Triage is paused.
      </Notice>
    )
  }
  if (!loaded.data) return loaded.status ?? null
  const triage = latest ?? loaded.data

  return (
    <section className="triage">
      <p className="triage-note">
        Triage finds issues Studio can fix and flags the rest for you.{' '}
        {triage.autoTriageEnabled ? 'Automatic fixes are on.' : 'Automatic fixes are off.'}
      </p>
      {reloadFailed && <Notice error>Studio could not read the latest triage status.</Notice>}
      <TriageWaiting waiting={triage.waiting} onUnconfirmed={reload} />
      <div className="triage-grid">
        <TriageSettings triage={triage} />
        <Card className="triage-panel">
          <h2>This session</h2>
          <dl className="triage-stats">
            <div>
              <dt>Problems checked</dt>
              <dd>{triage.stats.totalEvaluated}</dd>
            </div>
            <div>
              <dt>Resolved automatically</dt>
              <dd>{triage.stats.autoResolved}</dd>
            </div>
            <div>
              <dt>Sent to you for a decision</dt>
              <dd>{triage.stats.escalatedToHuman}</dd>
            </div>
          </dl>
        </Card>
      </div>
    </section>
  )
}

const finishedStates = ['done', 'failed', 'lost', 'unknown']

function isFinished(status: JobStatus | undefined) {
  return status !== undefined && finishedStates.includes(status.state)
}

function countWords(count: number) {
  if (count === 0) return 'No problems wait.'
  return `${count} ${count === 1 ? 'problem waits' : 'problems wait'}.`
}

// Runs the waiting problems one after another; a lost or unknown reply stops the run, not repeated.
function TriageWaiting({
  waiting,
  onUnconfirmed,
}: {
  waiting: Waiting[]
  onUnconfirmed: () => Promise<void>
}) {
  const [running, setRunning] = useState(false)
  const [statuses, setStatuses] = useState<Record<string, JobStatus>>({})
  const current = waiting.find(
    (item) => !item.needsPerson && !isFinished(statuses[item.id]),
  )
  const stale = Object.values(statuses).some(
    (next) => next.state === 'lost' || next.state === 'unknown',
  )

  useEffect(() => {
    if (running && !current) setRunning(false)
  }, [running, current])

  useEffect(() => {
    if (stale) void onUnconfirmed()
  }, [stale, onUnconfirmed])

  const report = useCallback((id: string, next: JobStatus) => {
    setStatuses((previous) => ({ ...previous, [id]: next }))
    if (next.state === 'lost' || next.state === 'unknown') setRunning(false)
  }, [])

  return (
    <Card className="triage-panel">
      <div className="triage-head">
        <h2>Waiting problems</h2>
        <p className="triage-note">{countWords(waiting.length)}</p>
      </div>
      <ul className="triage-list">
        {waiting.map((item) => (
          <TriageRow
            key={item.id}
            item={item}
            active={running && current?.id === item.id}
            onStatus={report}
          />
        ))}
      </ul>
      <div className="triage-actions">
        <Button variant="primary" disabled={!current || running} onClick={() => setRunning(true)}>
          Run triage
        </Button>
      </div>
    </Card>
  )
}

interface RowProps {
  item: Waiting
  active: boolean
  onStatus: (id: string, status: JobStatus) => void
}

function TriageRow({ item, active, onStatus }: RowProps) {
  const job = useJob('triage', item.id)
  const { status } = job

  useEffect(() => {
    onStatus(item.id, status)
  }, [item.id, status, onStatus])

  useEffect(() => {
    if (active && status.state === 'idle') {
      void job.start('triage/evaluate', { escalationId: item.id })
    }
  }, [active, status.state, item.id, job])

  const words = rowWords(item, status)
  return (
    <li className="triage-row">
      <div>
        <b>{item.taskName ?? 'Problem'}</b>
        <p>{item.summary}</p>
      </div>
      <div className="triage-actions">
        <span className="tech-tone" data-tone={words.tone}>
          {words.text}
        </span>
        {words.link && (
          <Button onClick={() => openNeeds(item.id)}>Open in Needs you</Button>
        )}
      </div>
    </li>
  )
}

interface Words {
  text: string
  tone: 'ok' | 'wait' | 'ink' | 'bad'
  link?: boolean
}

function rowWords(item: Waiting, status: JobStatus): Words {
  if (item.needsPerson) return { text: 'Already needs you. Not run again.', tone: 'wait', link: true }
  if (status.state === 'idle') return { text: 'Waiting to run', tone: 'ink' }
  if (status.state === 'done') return doneWords(status.result)
  if (status.state === 'failed') return { text: status.message, tone: 'bad' }
  return unconfirmedOf(status.state) ?? { text: 'Running', tone: 'ink' }
}

function doneWords(result: unknown): Words {
  const parsed = verdict.safeParse(result)
  if (!parsed.success) return { text: 'Studio couldn’t read this result.', tone: 'bad' }
  if (parsed.data.classification === 'AUTO_RESOLVE') return { text: 'Settled by itself', tone: 'ok' }
  return { text: 'Waits in Needs you', tone: 'wait', link: true }
}

// Opens the decision on the Needs you page.
function openNeeds(id: string) {
  goTo({
    page: 'Overview',
    tasksTab: 'board',
    filter: 'All',
    requests: { decision: 'review/' + id },
    stack: [],
  })
}

function TriageSettings({ triage }: { triage: TriageStatus }) {
  const [enabled, setEnabled] = useState(triage.autoTriageEnabled)
  const [threshold, setThreshold] = useState(triage.riskThreshold)
  const [asking, setAsking] = useState(false)
  const [saving, setSaving] = useState(false)
  const [message, setMessage] = useState<{ text: string; error?: boolean }>()

  async function save() {
    setAsking(false)
    setSaving(true)
    setMessage(undefined)
    try {
      await api('triage/config', 'POST', { autoTriageEnabled: enabled, riskThreshold: threshold })
      setMessage({ text: 'Triage settings saved for this project.' })
    } catch (error) {
      const text = error instanceof ApiError && error.status < 500 ? error.message : writeLost
      setMessage({ text, error: true })
    } finally {
      setSaving(false)
    }
  }

  return (
    <Card className="triage-panel">
      <h2>Triage</h2>
      <Switch
        label="Automatic triage"
        help="When this is on, Studio fixes what you allow and asks you about the rest."
        checked={enabled}
        onChange={setEnabled}
      />
      <Select
        label="Allowed changes"
        value={threshold}
        onChange={(event) => setThreshold(event.target.value as Threshold)}
      >
        <option value="safe_contracts_only">Only safe additions to contracts</option>
        <option value="all_non_destructive">All non-destructive fixes</option>
      </Select>
      <div className="triage-actions">
        <p className="triage-note">Saved for this project.</p>
        <Button variant="primary" onClick={() => setAsking(true)} disabled={saving}>
          Save changes
        </Button>
      </div>
      {message && <p role={message.error ? 'alert' : 'status'}>{message.text}</p>}
      {asking && (
        <Dialog labelledBy="triage-save-title" onClose={() => setAsking(false)}>
          <div className="triage-dialog">
            <h2 id="triage-save-title">Save triage settings?</h2>
            <p>
              {enabled
                ? 'Checks start for new problems once saved.'
                : 'Checks stop once saved.'}
            </p>
            <div className="triage-actions">
              <Button onClick={() => setAsking(false)}>Cancel</Button>
              <Button variant="primary" onClick={() => void save()}>
                Save changes
              </Button>
            </div>
          </div>
        </Dialog>
      )}
    </Card>
  )
}
