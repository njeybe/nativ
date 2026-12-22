import { EmptyState } from '../components/ui/EmptyState'
import type { Entry, ScorecardReply, TaskScore } from './contract'
import { codeStyle, useDetail } from './RunLog'
import { stamp } from './summary'

function checkResults(task: string, events: Entry[], attempts: TaskScore['attempts']) {
  const results = attempts.map((attempt) => ({ ...attempt, at: Date.parse(attempt.at) }))
  // The scorecard and live feed can contain the same verification event.
  for (const event of events) {
    if (event.task !== task || !['Checks passed', 'Check failed'].includes(event.label)) continue
    const pass = event.state === 'Done'
    if (results.some((item) => item.at === event.at && item.pass === pass)) continue
    results.push({ at: event.at, pass, class: pass ? 'pass' : 'fail' })
  }
  return results.sort((a, b) => b.at - a.at)
}

export function Checks({
  task,
  command,
  events,
}: {
  task?: string | null
  command?: string | null
  events: Entry[]
}) {
  const path = task ? 'scorecard?' + new URLSearchParams({ task }) : undefined
  const { data, status } = useDetail<ScorecardReply>(path, 'scorecard')
  if (!task) return <EmptyState title="No task linked to this agent" />
  const results = checkResults(task, events, data?.task.attempts ?? [])

  return (
    <section aria-label="Verification" className="history">
      <h3>Check command</h3>
      {command ? <pre style={codeStyle}>{command}</pre> : <p>No command recorded.</p>}
      {status}
      {!status && !results.length && <EmptyState title="No checks recorded yet" />}
      {!!results.length && (
        <>
          <h3>
            {status ? 'Recent activity' : 'Attempts'} ({results.length})
          </h3>
          {results.map((result, index) => {
            const skipped = result.class === 'skipped'
            const outcome = skipped ? 'Skipped' : result.pass ? 'Passed' : 'Failed'
            return (
              <div key={index} className="flex proof-meta">
                {!status && <b>Attempt {results.length - index}</b>}
                <time>{stamp(result.at)}</time>
                <strong data-outcome={outcome.toLowerCase()}>{outcome}</strong>
              </div>
            )
          })}
        </>
      )}
    </section>
  )
}
