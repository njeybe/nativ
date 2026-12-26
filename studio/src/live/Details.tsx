import { inbox } from './request-list'
import { useControl } from './PlanControls'
import type { Work } from './contract'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '../components/ui/shadcn/Tabs'
import { Changes } from './Changes'
import { Checks } from './Checks'
import { Decisions } from './Decisions'
import { verdictActor, verdictLabel } from './LiveActivity'
import { RunLog, runOverview } from './RunLog'
import { Proofs } from './Proofs'
import { Button } from '../components/ui/Button'
import { EmptyState } from '../components/ui/EmptyState'
import { RoleMark } from './RoleMark'
import { label, stamp } from './summary'
import { goTo, type InspectorTab, type Panel, type TechnicalTool, type View } from './view'

type Refresh = () => Promise<unknown>

// Each link opens the matching Settings → Technical tool.
function openTool(technical: TechnicalTool) {
  goTo({ page: 'Settings', tasksTab: 'board', filter: 'All', technical, stack: [] })
}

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
      <nav className="technical-links" aria-label="Technical details">
        <Button variant="link" onClick={() => openTool('runs')}>
          Runs
        </Button>
        <Button variant="link" onClick={() => openTool('worktrees')}>
          Changes
        </Button>
        <Button variant="link" onClick={() => openTool('worktrees')}>
          Worktree
        </Button>
      </nav>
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
