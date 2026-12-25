import { inbox, unmatchedLabel } from './inbox'
import { useControl } from './PlanControls'
import type { RequestCard, Work } from './contract'
import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { reviewStatus, subscribeReview } from './client'
import { DecisionActions, hostOnly, lowRisk, ReviewList, UndoBanner } from './ReviewList'
import { Notice } from '../components/ui/Notice'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '../components/ui/shadcn/Tabs'
import { Changes } from './Changes'
import { Checks } from './Checks'
import { Decisions, decisionHistory } from './Decisions'
import { verdictActor, verdictLabel } from './LiveActivity'
import { RunLog, runOverview } from './RunLog'
import { Proofs } from './Proofs'
import { Monitor } from 'lucide-react'
import { Button } from '../components/ui/Button'
import { ListRow } from '../components/ui/ListRow'
import { EmptyState } from '../components/ui/EmptyState'
import { RoleMark } from './RoleMark'
import { label, stamp } from './summary'
import type { InspectorTab, Panel, View } from './view'

type Refresh = () => Promise<unknown>

function TaskControls({ task, refresh }: { task: Work; refresh: Refresh }) {
  const { busy, send, notice } = useControl(refresh)
  const ready = task.status === 'Queued' && !task.waiting.length
  function act(action: 'claim' | 'run' | 'stop', message: string) {
    void send('task', { taskId: task.id, action }, message)
  }
  return (
    <section aria-label="Task controls">
      <div className="flex">
        <Button
          variant="secondary"
          disabled={!ready || busy}
          onClick={() => act('claim', 'Task claimed.')}
        >
          Claim task
        </Button>
        <small>Mark this task in progress for a chat agent.</small>
      </div>
      <div className="flex">
        <Button
          variant="secondary"
          disabled={!ready || busy}
          onClick={() => act('run', 'Background run requested.')}
        >
          Run task
        </Button>
        <small>Start a background runner for this task.</small>
      </div>
      <div className="flex">
        <Button
          variant="secondary"
          disabled={task.status !== 'Running' || busy}
          onClick={() => act('stop', 'Stop requested for this task.')}
        >
          Stop task
        </Button>
        <small>Stop only this task. The rest of the plan continues.</small>
      </div>
      {notice}
    </section>
  )
}

type DetailsProps = {
  panel: Panel
  view: View
  owner: boolean
  refresh: Refresh
  onTabChange: (tab: InspectorTab) => void
}

export function Details({ panel, view, owner, refresh, onTabChange }: DetailsProps) {
  const { data, open, offline } = view
  const unavailable = offline
    ? 'Reconnect to review evidence.'
    : owner
      ? undefined
      : 'Read-only. To review evidence, run nativ studio in a terminal.'
  if (panel.kind === 'requests') return <InboxPanel view={view} owner={owner} />
  if (panel.kind === 'model') return <h2 id="detail-title">Role unavailable</h2>
  const lane = panel.kind === 'lane' ? data.lanes.find((l) => l.id === panel.id) : undefined
  const finished = panel.kind === 'lane' ? data.past.find((p) => p.id === panel.id) : undefined
  const taskId = panel.kind === 'task' ? panel.id : (lane ?? finished)?.task
  const task = data.tasks.find((t) => t.id === taskId)
  if (!task && !lane && !finished) return <h2 id="detail-title">No longer in the current snapshot</h2>
  // The shared run overview includes verdicts. This inspector shows them in Evidence.
  const overview = { ...view, data: { ...data, verdicts: [] } }
  const verdicts = data.verdicts.filter((v) => v.task === taskId)
  const role = finished ? finished.role : (lane?.role ?? task!.role)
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
      <Tabs
        key={[panel.kind, panel.id, taskId].join('/')}
        value={panel.tab ?? 'overview'}
        onValueChange={(value) => onTabChange(value as InspectorTab)}
        style={{ marginTop: 'var(--space-4)' }}
      >
        <TabsList
          variant="line"
          aria-label="Inspector"
          style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 'var(--space-1)' }}
        >
          <TabsTrigger value="overview">Overview</TabsTrigger>
          <TabsTrigger value="transcript">Transcript</TabsTrigger>
          <TabsTrigger value="changes">Changes</TabsTrigger>
          <TabsTrigger value="checks">Checks</TabsTrigger>
          <TabsTrigger value="evidence">Evidence</TabsTrigger>
          <TabsTrigger value="decisions">Decisions</TabsTrigger>
        </TabsList>
        <TabsContent value="overview" style={{ paddingTop: 'var(--space-3)' }}>
          {panel.kind === 'task' && task && owner && !offline && (
            <TaskControls key={task.id} task={task} refresh={refresh} />
          )}
          {task?.reason && (
            <section>
              <h3>Why it’s blocked</h3>
              <p>{task.reason}</p>
            </section>
          )}
          {!!task?.waiting.length && <p>Waiting on {task.waiting.join(', ')}.</p>}
          {task && inbox(data).pending.some((r) => r.tasks.includes(task.id)) && (
            <Button variant="secondary" onClick={() => open({ kind: 'requests' })}>
              View requests
            </Button>
          )}
          {runOverview(overview, task, lane, finished)}
        </TabsContent>
        <TabsContent value="transcript">
          {unavailable ? (
            <p role="status">
              {owner ? unavailable : 'Read-only. To view transcripts, run nativ studio in a terminal.'}
            </p>
          ) : (
            <RunLog task={taskId} started={(lane ?? finished)?.started} />
          )}
        </TabsContent>
        <TabsContent value="changes">
          {unavailable ? <p role="status">{unavailable}</p> : <Changes task={taskId} />}
        </TabsContent>
        <TabsContent value="checks">
          {unavailable ? (
            <p role="status">{unavailable}</p>
          ) : (
            <Checks task={taskId} command={task?.verify} events={data.events} />
          )}
        </TabsContent>
        <TabsContent value="evidence">
          {unavailable ? (
            <p role="status">{unavailable}</p>
          ) : taskId ? (
            <Proofs task={taskId} />
          ) : (
            <EmptyState title="No task linked to this agent" />
          )}
          {!!verdicts.length && (
            <section className="history">
              <h3>Criterion decisions</h3>
              {verdicts.map((v, index) => (
                <div className="flex" key={index}>
                  <time>{stamp(v.at)}</time>
                  {verdictLabel(v)} · {verdictActor(v)}
                </div>
              ))}
            </section>
          )}
        </TabsContent>
        <TabsContent value="decisions">
          <Decisions task={taskId} view={view} />
        </TabsContent>
      </Tabs>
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
      {hostOnly(item) && (
        <small className="flex">
          <Monitor size={16} /> Review on this computer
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

function InboxPanel({ view, owner }: { view: View; owner: boolean }) {
  const status = useSyncExternalStore(subscribeReview, reviewStatus)
  const { pending, count, history } = inbox(status.fresh?.snapshot ?? view.data)
  const [expanded, setExpanded] = useState(false)
  const [reviewing, setReviewing] = useState<string>()
  const heading = useRef<HTMLHeadingElement>(null)
  const allowed = owner && !view.offline && status.fresh?.owner !== false
  const ready = allowed && !status.busy && !status.needsRefresh
  const eligible = pending.filter(lowRisk)
  const current = pending.find((item) => item.id === reviewing)
  const list = reviewing === 'list' && eligible.length > 0
  const back = () => setReviewing(undefined)
  useEffect(() => {
    if (!ready || (!current && !list)) setReviewing(undefined)
  }, [ready, current, list])
  useEffect(() => {
    heading.current?.focus()
  }, [reviewing, status.result, status.error])
  return (
    <>
      <h2 id="detail-title" tabIndex={-1} ref={heading}>
        Needs you
      </h2>
      {!owner && <Notice>Read-only. To decide requests, run nativ studio in a terminal.</Notice>}
      {allowed && status.busy && <Notice>Checking the decision on this computer…</Notice>}
      {allowed && status.error && <Notice error>{status.error}</Notice>}
      {allowed && status.needsRefresh && (
        <Notice>Waiting for a fresh snapshot before another decision.</Notice>
      )}
      {allowed && status.result && <Notice>{status.result}</Notice>}
      {ready && status.batches.map((batch) => <UndoBanner key={batch.batchId} {...batch} />)}
      {ready && list ? (
        <ReviewList key={JSON.stringify(eligible)} items={eligible} back={back} />
      ) : ready && current && !hostOnly(current) ? (
        <>
          <OwnerDecision item={current} view={view} />
          <DecisionActions key={JSON.stringify(current)} item={current} back={back} />
        </>
      ) : (
        <>
          <h3>Your decisions · {count} open</h3>
          {ready && eligible.length > 0 && (
            <Button variant="secondary" onClick={() => setReviewing('list')}>
              Review low-risk changes ({eligible.length})
            </Button>
          )}
          {pending.map((item) => (
            <div key={item.id}>
              <OwnerDecision item={item} view={view} />
              {ready && !hostOnly(item) && (
                <Button variant="secondary" onClick={() => setReviewing(item.id)}>
                  Review
                </Button>
              )}
            </div>
          ))}
          {!count && <EmptyState title="No decisions waiting" />}
          <section className="decision">
            <Button variant="secondary" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
              Decision history ({history.length})
            </Button>
            {expanded && !history.length && <p>No past decisions</p>}
            {expanded && decisionHistory(history)}
          </section>
        </>
      )}
    </>
  )
}
