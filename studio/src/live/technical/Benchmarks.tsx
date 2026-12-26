import { useEffect, useState } from 'react'
import { Play } from 'lucide-react'
import { z } from 'zod'
import { Button } from '../../components/ui/Button'
import { Card } from '../../components/ui/Card'
import { Dialog } from '../../components/ui/Dialog'
import { EmptyState } from '../../components/ui/EmptyState'
import { Notice } from '../../components/ui/Notice'
import type { Snapshot } from '../contract'
import { stamp } from '../summary'
import { useDetail } from '../RunLog'
import { useJob } from '../useJob'
import { offlineText, unconfirmedOf } from './job-texts'
import './benchmarks.css'

interface Props {
  data: Snapshot
  owner: boolean
  offline: boolean
}

interface Measure {
  id: string
  value: number
  target: number
  verdict: string
}

interface VerdictWords {
  text: string
  tone: 'ok' | 'wait' | 'ink'
}

interface Row {
  label: string
  passed: number
  total: number
  rate: number | null
  medianWallMs: number | null
}

interface Summary {
  measures: Measure[]
  rows: Row[]
  trend: { milestoneId: string; rate: number }[]
}

interface ReportReply {
  report: { timestamp: string } | null
}

const missing = 'The team has not written this in plain words yet.'
const verdictWords: Record<string, VerdictWords> = {
  'On track': { text: 'Target met', tone: 'ok' },
  'Worth a look': { text: 'Below target', tone: 'wait' },
  'Not enough data': { text: 'Not enough data', tone: 'ink' },
}
const runResult = z.object({ summaryUnread: z.boolean().optional(), note: z.string().optional() })

const percent = (rate: number) => `${Math.round(rate * 100)}%`
const minutes = (ms: number) => `${Math.max(1, Math.round(ms / 60000))} min`

// Shows the last report when a run fails; a new run re-reads everything once Core finishes it.
export function Benchmarks({ data, owner, offline }: Props) {
  const job = useJob('benchmarks', 'project')
  const [asking, setAsking] = useState(false)
  const [runs, setRuns] = useState(0)
  const running = job.status.state === 'starting' || job.status.state === 'running'
  const unconfirmed = unconfirmedOf(job.status.state)

  // A run that is finished, lost or unknown reads the results again. Nothing is run again.
  useEffect(() => {
    if (job.status.state === 'done' || unconfirmed) setRuns((count) => count + 1)
  }, [job.status.state])

  if (!owner) {
    return <Notice>Read-only. To see benchmarks, run nativ studio in a terminal.</Notice>
  }
  if (offline) {
    return (
      <Notice error>
        {offlineText} Showing the last update from {stamp(data.at)}. Benchmarks are paused.
      </Notice>
    )
  }

  return (
    <section className="benchmarks">
      <div className="benchmarks-intro">
        <p>Project results</p>
        <Button onClick={() => setAsking(true)} disabled={running}>
          <Play size={18} aria-hidden="true" />
          {running ? 'Running…' : 'Run benchmark'}
        </Button>
      </div>
      {running && <p role="status">Benchmark running on this computer…</p>}
      {job.status.state === 'done' && <RunNotice result={job.status.result} />}
      {job.status.state === 'failed' && <p role="alert">{job.status.message}</p>}
      {unconfirmed && (
        <p className="tech-tone" data-tone={unconfirmed.tone} role="status">
          {unconfirmed.text}
        </p>
      )}
      <Results key={runs} data={data} onRun={() => setAsking(true)} />
      {asking && (
        <Dialog labelledBy="benchmark-run-title" onClose={() => setAsking(false)}>
          <div className="benchmarks-dialog">
            <h2 id="benchmark-run-title">Run a benchmark?</h2>
            <p>The new report replaces the last one.</p>
            <div className="benchmarks-actions">
              <Button onClick={() => setAsking(false)}>Cancel</Button>
              <Button
                variant="primary"
                onClick={() => {
                  setAsking(false)
                  void job.start('benchmarks/run', {})
                }}
              >
                Run benchmark
              </Button>
            </div>
          </div>
        </Dialog>
      )}
    </section>
  )
}

function RunNotice({ result }: { result: unknown }) {
  const { summaryUnread, note } = runResult.parse(result)
  if (summaryUnread) return <Notice>{note}</Notice>
  return <p role="status">New benchmark report ready.</p>
}

function Results({ data, onRun }: { data: Snapshot; onRun: () => void }) {
  const summary = useDetail<Summary>('benchmarks/summary', 'benchmarks')
  const latest = useDetail<ReportReply>('benchmarks', 'the latest report')
  if (!summary.data || !latest.data) return summary.status ?? latest.status ?? null
  const { trend, rows, measures } = summary.data
  const report = latest.data.report
  if (!trend.length && !rows.length && !report) {
    return (
      <EmptyState title="No benchmark results yet">
        <Button variant="primary" onClick={onRun}>
          <Play size={18} aria-hidden="true" />
          Run benchmark
        </Button>
      </EmptyState>
    )
  }
  return (
    <div className="benchmarks-grid">
      <div className="benchmarks-main">
        <Card className="benchmarks-panel">
          <h2>Tasks that passed on the first try</h2>
          <p className="benchmarks-note">By milestone, from oldest to newest</p>
          <Trend points={trend} data={data} />
        </Card>
        <Card className="benchmarks-panel">
          <h2>First try</h2>
          <ul className="benchmarks-rows">
            {rows.map((row) => (
              <li key={row.label}>
                <div>
                  <b>{row.label}</b>
                  <small>
                    {row.medianWallMs === null
                      ? 'Typical time not recorded'
                      : `Typical time · ${minutes(row.medianWallMs)}`}
                  </small>
                </div>
                <span>
                  {row.passed} of {row.total}
                  {row.rate !== null && ` · ${percent(row.rate)}`}
                </span>
              </li>
            ))}
          </ul>
        </Card>
      </div>
      <Card className="benchmarks-latest">
        <h2>Latest benchmark</h2>
        {report ? (
          <p className="benchmarks-note">{stamp(Date.parse(report.timestamp))}</p>
        ) : (
          <p className="benchmarks-note">No benchmark report yet.</p>
        )}
        <ul className="benchmarks-rows">
          {measures.map((measure) => {
            const words = verdictWords[measure.verdict] ?? { text: measure.verdict, tone: 'ink' }
            return (
              <li key={measure.id}>
                <div>
                  <b>{measure.id}</b>
                  <small>
                    Value {percent(measure.value)} · target {percent(measure.target)}
                  </small>
                </div>
                <span className="tech-tone" data-tone={words.tone}>
                  {words.text}
                </span>
              </li>
            )
          })}
        </ul>
      </Card>
    </div>
  )
}

function Trend({ points, data }: { points: Summary['trend']; data: Snapshot }) {
  if (!points.length) return <p>No finished milestones yet.</p>
  const names = new Map(data.milestones.map((milestone) => [milestone.id, milestone.name]))
  return (
    <ol className="benchmarks-bars">
      {points.map((point, index) => (
        <li key={point.milestoneId} data-current={index === points.length - 1 || undefined}>
          <span className="benchmarks-value">{percent(point.rate)}</span>
          <span className="benchmarks-bar">
            <span style={{ height: percent(point.rate) }} />
          </span>
          <span className="benchmarks-label">{names.get(point.milestoneId) ?? missing}</span>
        </li>
      ))}
    </ol>
  )
}
