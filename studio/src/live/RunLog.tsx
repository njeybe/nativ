import { useEffect, useState } from 'react'
import { Button } from '../components/ui/Button'
import { EmptyState } from '../components/ui/EmptyState'
import { Select } from '../components/ui/Select'
import { Skeleton } from '../components/ui/Skeleton'
import { Switch } from '../components/ui/Switch'
import { api, ApiError } from './client'
import type { LogsReply, RunsReply, RunTranscriptReply } from './contract'
import { label, settingFor, taskRole, stamp, time } from './summary'
import { SlidersHorizontal } from 'lucide-react'
import { verdictActor, verdictLabel } from './LiveActivity'
import type { Lane, PastRun, Work } from './contract'
import type { View } from './view'

type Result<T> = { path: string; data?: T; missing?: boolean }

// Keep owner reads local to the mounted tab. Never show an earlier selection while loading.
export function useDetail<T>(path: string | undefined, name: string) {
  const [result, setResult] = useState<Result<T>>()
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    setResult(undefined)
    if (!path) return
    let active = true
    api(path).then(
      (data) => {
        if (active) setResult({ path, data: data as T })
      },
      (error) => {
        if (active) setResult({ path, missing: error instanceof ApiError && error.status === 404 })
      },
    )
    return () => {
      active = false
    }
  }, [path, attempt])

  function retry() {
    setResult(undefined)
    setAttempt((value) => value + 1)
  }

  if (!path) return {}
  if (result?.path !== path) return { status: <Skeleton label={`Loading ${name}`} /> }
  if (result.data) return { data: result.data }
  if (result.missing) return { status: <EmptyState title={`No ${name} available`} /> }
  return {
    status: (
      <p role="alert">
        Could not load {name}.{' '}
        <Button variant="secondary" onClick={retry}>
          Retry
        </Button>
      </p>
    ),
  }
}

export const codeStyle = {
  whiteSpace: 'pre-wrap',
  overflowWrap: 'anywhere',
  fontSize: 'var(--text-small)',
  lineHeight: 1.6,
  background: 'var(--canvas)',
  borderRadius: 'var(--radius-control)',
  padding: 'var(--space-3)',
} as const

export function RunLog({ task, started }: { task?: string | null; started?: number }) {
  const [raw, setRaw] = useState(false)
  const [selected, setSelected] = useState('')
  const query = task ? new URLSearchParams({ task }) : undefined
  const runs = useDetail<RunsReply>(query ? 'runs?' + query : undefined, 'runs')
  const list = runs.data?.runs
  const matching = list?.find((run) => Date.parse(run.startedAt) === started)
  // Core also accepts a task id for a recording that outlived the runner history.
  const run = selected || matching?.runId || list?.[0]?.runId || task
  const transcript = useDetail<RunTranscriptReply>(
    !raw && list && run ? 'transcript?' + new URLSearchParams({ run }) : undefined,
    'transcript',
  )
  const log = useDetail<LogsReply>(raw && query ? 'logs?' + query : undefined, 'raw log')

  if (!task) return <EmptyState title="No task linked to this agent" />
  const record = transcript.data
  return (
    <section aria-label="Run history">
      <Switch label="Raw log" checked={raw} onChange={setRaw} />
      {raw ? (
        <>
          <small>
            Latest run for {task}
            {log.data?.truncated && ' · Log truncated'}
          </small>
          {log.status ??
            (log.data?.log ? (
              <pre style={codeStyle}>{log.data.log}</pre>
            ) : (
              <EmptyState title="No raw log available" />
            ))}
        </>
      ) : (
        <>
          {runs.status}
          {list && list.length > 0 && (
            <Select
              label={`Run for ${task}`}
              value={run ?? undefined}
              onChange={(e) => setSelected(e.target.value)}
            >
              {list.map((item) => (
                <option key={item.runId} value={item.runId}>
                  {stamp(Date.parse(item.startedAt))} · {item.model ?? item.engine} · {item.status}
                </option>
              ))}
            </Select>
          )}
          {transcript.status}
          {record &&
            (record.events ? (
              <>
                <p>
                  <small>
                    {record.runId} · {record.events} {record.events === 1 ? 'event' : 'events'}
                  </small>
                </p>
                <ol aria-label="Transcript events" style={{ listStyle: 'none', padding: 0 }}>
                  {record.text.split(/\n(?=\[\d+:\d{2}\] )/).map((entry, index) => (
                    <li
                      key={index}
                      style={{ borderTop: '1px solid var(--line)', paddingBlock: 'var(--space-3)' }}
                    >
                      <code style={{ whiteSpace: 'pre-wrap', fontSize: 'var(--text-small)' }}>
                        {entry}
                      </code>
                    </li>
                  ))}
                </ol>
              </>
            ) : (
              <EmptyState title="No transcript events yet" />
            ))}
        </>
      )}
    </section>
  )
}

export function runOverview(view: View, task?: Work, lane?: Lane, finished?: PastRun) {
  const { data, open } = view
  const role = finished ? finished.role : (lane?.role ?? task?.role)
  const assigned = !lane && task ? taskRole(task) : role
  const assignment = assigned ? settingFor(assigned, data.roles) : undefined
  const planned = task && (!lane || taskRole(task) === assignment?.role) ? task.planned : null
  const runs = lane || finished ? (lane ? [lane] : []) : data.lanes.filter((l) => l.task === task?.id)
  const past = finished ? [finished] : data.past.filter((p) => p.task === task?.id)
  const history = task ? data.events.filter((e) => e.task === task.id).slice(0, 8) : []
  const verdicts = task ? data.verdicts.filter((v) => v.task === task.id).slice(0, 8) : []
  return (
    <>
      <section>
        <h3>Model assignment</h3>
        <dl>
          {runs.map((run) => (
            <div key={run.id}>
              <dt>This run · {label(run.role)}</dt>
              <dd>
                {run.model ?? 'Not reported'}
                {run.effort && ' · ' + run.effort}
              </dd>
            </div>
          ))}
          {past.map((run) => (
            <div key={run.id}>
              <dt>
                Finished run · {run.role ? label(run.role) : 'Role not reported'} · {run.result}
              </dt>
              <dd>
                {run.model ?? 'Not reported'}
                {run.effort && ' · ' + run.effort}
              </dd>
            </div>
          ))}
          {!runs.length && !past.length && task?.status !== 'Queued' && (
            <div>
              <dt>Recorded run</dt>
              <dd>Not reported</dd>
            </div>
          )}
          <div>
            <dt>Next run</dt>
            <dd>{planned ?? assignment?.model ?? (assignment ? 'Provider default' : 'Unavailable')}</dd>
          </div>
        </dl>
        {assignment && (
          <Button variant="secondary" onClick={() => open({ kind: 'model', role: assignment.role })}>
            <SlidersHorizontal size={17} />
            {label(assignment.role)} model settings
          </Button>
        )}
      </section>
      {lane && (
        <p>
          Started {stamp(lane.started)} · {lane.step}
        </p>
      )}
      {finished && (
        <p>
          Ran {stamp(finished.started)} to {stamp(finished.ended)}
        </p>
      )}
      {!!verdicts.length && (
        <section className="history">
          <h3>Criterion decisions</h3>
          {verdicts.map((v, index) => (
            <div className="flex" key={index}>
              <time>{time(v.at)}</time>
              {verdictLabel(v)} · {verdictActor(v)}
            </div>
          ))}
        </section>
      )}
      {!!history.length && (
        <section className="history">
          <h3>Recent activity</h3>
          {history.map((event, index) => (
            <div className="flex" key={index}>
              <time>{time(event.at)}</time>
              {event.label}
            </div>
          ))}
        </section>
      )}
    </>
  )
}
