import { useState } from 'react'
import { Card } from '../../components/ui/Card'
import { Dialog } from '../../components/ui/Dialog'
import { Notice } from '../../components/ui/Notice'
import { Select } from '../../components/ui/Select'
import { Switch } from '../../components/ui/Switch'
import { Button } from '../../components/ui/Button'
import { ApiError, api } from '../client'
import type { Snapshot } from '../contract'
import { useDetail } from '../RunLog'
import { stamp } from '../summary'
import './benchmarks.css'

interface Props {
  data: Snapshot
  owner: boolean
  offline: boolean
}

type Threshold = 'safe_contracts_only' | 'all_non_destructive'

interface TriageStatus {
  autoTriageEnabled: boolean
  riskThreshold: Threshold
  stats: { totalEvaluated: number; autoResolved: number; escalatedToHuman: number }
}

const writeLost = 'Reply lost. Check the latest state before trying again.'

// Triage settings and what Studio has checked so far, read from Core's triage status.
export function Triage({ data, owner, offline }: Props) {
  const live = owner && !offline
  const status = useDetail<TriageStatus>(live ? 'triage/status' : undefined, 'triage settings')

  if (!owner) {
    return <Notice>Read-only. To see triage, run nativ studio in a terminal.</Notice>
  }
  if (offline) {
    return (
      <Notice error>
        Studio can’t reach nativ Core. Showing the last update from {stamp(data.at)}. Triage is
        paused.
      </Notice>
    )
  }
  if (!status.data) return status.status ?? null
  const triage = status.data

  return (
    <section className="triage">
      <p className="triage-note">
        Triage finds issues Studio can fix and flags the rest for you.{' '}
        {triage.autoTriageEnabled ? 'Automatic fixes are on.' : 'Automatic fixes are off.'}
      </p>
      <div className="triage-grid">
        <TriageSettings triage={triage} />
        <Card className="triage-panel">
          <h2>This session</h2>
          <dl className="triage-stats">
            <div>
              <dt>Escalations checked</dt>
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
                ? 'Checks start for new escalations once saved.'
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
