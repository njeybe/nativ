import { inbox, unmatchedLabel } from './inbox'
import type { RequestCard } from './contract'
import { useState } from 'react'
import { Proofs } from './Proofs'
import { Monitor, SlidersHorizontal } from 'lucide-react'
import { Button } from '../components/ui/Button'
import { ListRow } from '../components/ui/ListRow'
import { EmptyState } from '../components/ui/EmptyState'
import { RoleMark } from './RoleMark'
import { label, settingFor, taskRole, stamp, time } from './summary'
import { verdictActor, verdictLabel } from './LiveActivity'
import type { Panel, View } from './view'

// Leaving the live owner state unmounts the proof panel, so returning refetches the evidence.
function TaskReview({ task, unavailable }: { task: string; unavailable?: string }) {
  const [expanded, setExpanded] = useState(false)
  return (
    <>
      <Button variant="secondary" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
        {expanded ? 'Hide review' : 'Review'}
      </Button>
      {expanded && unavailable && <p role="status">{unavailable}</p>}
      {expanded && !unavailable && <Proofs task={task} />}
    </>
  )
}

export function Details({ panel, view, owner }: { panel: Panel; view: View; owner: boolean }) {
  const { data, open, offline } = view
  const unavailable = offline
    ? 'Reconnect to review evidence.'
    : owner
      ? undefined
      : 'Viewer access. Only an owner can review evidence.'
  if (panel.kind === 'requests') return <InboxPanel view={view} />
  if (panel.kind === 'model') return <h2 id="detail-title">Role unavailable</h2>
  const lane = panel.kind === 'lane' ? data.lanes.find((l) => l.id === panel.id) : undefined
  const finished = panel.kind === 'lane' ? data.past.find((p) => p.id === panel.id) : undefined
  const taskId = panel.kind === 'task' ? panel.id : (lane ?? finished)?.task
  const task = data.tasks.find((t) => t.id === taskId)
  if (!task && !lane && !finished) return <h2 id="detail-title">No longer in the current snapshot</h2>
  const role = finished ? finished.role : (lane?.role ?? task!.role)
  const assigned = !lane && task ? taskRole(task) : role
  const assignment = assigned ? settingFor(assigned, data.roles) : undefined
  const planned = task && (!lane || taskRole(task) === assignment?.role) ? task.planned : null
  const runs = lane || finished ? (lane ? [lane] : []) : data.lanes.filter((l) => l.task === task?.id)
  const past = finished ? [finished] : data.past.filter((p) => p.task === task?.id)
  const history = task ? data.events.filter((e) => e.task === task.id).slice(0, 8) : []
  const verdicts = task ? data.verdicts.filter((v) => v.task === task.id).slice(0, 8) : []
  return (
    <>
      <header>
        <span className="flex">
          {role && <RoleMark role={role} />}
          <b>{role ? label(role) : 'Role not reported'}</b>
        </span>
        <small>{lane?.state ?? finished?.result ?? task?.status}</small>
      </header>
      <h2 id="detail-title">{task?.title ?? lane?.step ?? 'Finished run'}</h2>
      {task && (
        <small>
          {task.milestone} · {task.id}
        </small>
      )}
      {panel.kind === 'task' && task && (
        <TaskReview key={task.id} task={task.id} unavailable={unavailable} />
      )}
      {task?.reason && (
        <section>
          <h3>Why it’s blocked</h3>
          <p>{task.reason}</p>
        </section>
      )}
      {!!task?.waiting.length && <p>Waiting on {task.waiting.join(', ')}.</p>}
      {task && inbox(data).pending.some((r) => r.tasks.includes(task.id)) && (
        <p>Review the open request on the host computer.</p>
      )}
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

function OwnerDecision({ item, view }: { item: RequestCard; view: View }) {
  const sameReason = item.reason === item.change
  return (
    <section className="decision">
      <small>
        {view.data.project} · {stamp(item.raised)}
      </small>
      {item.sensitive && (
        <small className="flex">
          <Monitor size={16} /> Review on host
        </small>
      )}
      {item.change === item.title && (
        <p>
          <small>{sameReason ? 'Reason and change' : 'Change'}</small>
        </p>
      )}
      <h3>{item.title}</h3>
      {!item.matched && <p>{unmatchedLabel}</p>}
      {item.tasks.map((id) => {
        const task = view.data.tasks.find((t) => t.id === id)
        return task ? (
          <ListRow key={id} onClick={() => view.open({ kind: 'task', id })} description={id}>
            {task.title}
          </ListRow>
        ) : (
          <p key={id}>{id}</p>
        )
      })}
      {!sameReason && (
        <p>
          <b>Reason</b>
          <br />
          {item.reason}
        </p>
      )}
      {item.change !== item.title && (
        <p>
          <b>{sameReason ? 'Reason and change' : 'Change'}</b>
          <br />
          {item.change || 'Not provided'}
        </p>
      )}
      <p>
        <b>Impact</b>
        <br />
        {item.impact || 'Not provided'}
      </p>
      <p>
        <b>Recommendation</b>
        <br />
        {item.recommendation ?? 'None provided'}
      </p>
      <p>
        <b>Alternatives</b>
        <br />
        {item.alternatives.join(' · ') || 'None provided'}
      </p>
    </section>
  )
}

function InboxPanel({ view }: { view: View }) {
  const { pending, count, history } = inbox(view.data)
  const [expanded, setExpanded] = useState(false)
  return (
    <>
      <h2 id="detail-title">Needs you</h2>
      <h3>Owner decisions · {count} open</h3>
      {pending.map((item) => (
        <OwnerDecision key={item.id} item={item} view={view} />
      ))}
      {!count && <EmptyState title="No decisions waiting" />}
      <section className="decision">
        <Button variant="secondary" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
          Decision history ({history.length})
        </Button>
        {expanded && !history.length && <p>No past decisions</p>}
        {expanded &&
          history.map((entry) => (
            <p key={entry.id}>
              <b>
                {entry.id} · {label(entry.decision)}
              </b>
              <br />
              {entry.actor ?? 'Actor unknown'} · {stamp(entry.at)}
            </p>
          ))}
      </section>
    </>
  )
}
