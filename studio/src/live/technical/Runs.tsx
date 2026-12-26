import { useState } from 'react'
import { Terminal } from 'lucide-react'
import { Card } from '../../components/ui/Card'
import { Notice } from '../../components/ui/Notice'
import { EmptyState } from '../../components/ui/EmptyState'
import { ListRow } from '../../components/ui/ListRow'
import { Sheet } from '../../components/ui/Sheet'
import { TabsContent, TabsList, TabsTrigger, Tabs } from '../../components/ui/shadcn/Tabs'
import type { Snapshot } from '../contract'
import { RunLog } from '../RunLog'
import { TaskFlow } from '../TaskFlow'
import { label, stamp, time } from '../summary'
import { viewOf } from '../view'
import { offlineText } from './job-texts'
import { taskName } from './WorktreeTools'

interface Props {
  data: Snapshot
  offline: boolean
}

export interface RunRow {
  key: string
  taskId: string | null
  role: string | null
  model: string | null
  state: string
  started: number
  ended: number | null
}

// Active runs and finished runs in one list, newest first.
export function runRows(data: Snapshot): RunRow[] {
  const active = data.lanes.map((lane) => ({
    key: 'active-' + lane.id,
    taskId: lane.task,
    role: lane.role,
    model: lane.model,
    state: lane.state,
    started: lane.started,
    ended: null,
  }))
  const finished = data.past.map((run) => ({
    key: 'finished-' + run.id,
    taskId: run.task,
    role: run.role,
    model: run.model,
    state: run.result,
    started: run.started,
    ended: run.ended,
  }))
  return [...active, ...finished].sort((a, b) => b.started - a.started)
}

function taskTitle(data: Snapshot, taskId: string | null) {
  if (!taskId) return 'Run without a task'
  const title = data.tasks.find((task) => task.id === taskId)?.title
  return taskName(title ?? 'Task outside this project', taskId)
}

export function Runs({ data, offline }: Props) {
  const rows = runRows(data)
  const [selected, setSelected] = useState<RunRow>()
  if (!rows.length) return <EmptyState title="No run recorded" />
  const count = `${rows.length} ${rows.length === 1 ? 'run' : 'runs'}`
  return (
    <>
      <div className="technical-intro">
        <span>
          <Terminal size={17} aria-hidden="true" />
          Read the steps and output for a run.
        </span>
      </div>
      {offline && (
        <Notice error>
          {offlineText} Showing the last update from {stamp(data.at)}. Changes are paused.
        </Notice>
      )}
      <Card className="technical-panel">
        <div className="technical-panel-head">
          <h2>Runs</h2>
          <small>{count}</small>
        </div>
        <ul className="technical-list">
          {rows.map((row) => (
            <li key={row.key}>
              <ListRow
                description={`${row.role ? label(row.role) : 'Role not reported'} · ${row.model ?? 'Model not reported'} · ${row.state} · ${stamp(row.started)}`}
                onClick={() => setSelected(row)}
              >
                <b>{taskTitle(data, row.taskId)}</b>
              </ListRow>
            </li>
          ))}
        </ul>
      </Card>
      {selected && (
        <Sheet
          labelledBy="run-title"
          backLabel="Runs"
          onBack={() => setSelected(undefined)}
          onClose={() => setSelected(undefined)}
        >
          <h2 id="run-title">{taskTitle(data, selected.taskId)}</h2>
          <RunDetail row={selected} data={data} offline={offline} />
        </Sheet>
      )}
    </>
  )
}

export function RunDetail({
  row,
  data,
  offline,
}: {
  row: RunRow
  data: Snapshot
  offline: boolean
}) {
  const [tab, setTab] = useState('transcript')
  return (
    <Tabs value={tab} onValueChange={setTab}>
      <TabsList variant="line" aria-label="Run details">
        <TabsTrigger value="transcript">Transcript</TabsTrigger>
        <TabsTrigger value="timeline">Timeline</TabsTrigger>
        <TabsTrigger value="dependencies">Dependencies</TabsTrigger>
      </TabsList>
      <TabsContent value="transcript">
        {offline ? (
          <Notice>Reconnect to read the transcript and raw log.</Notice>
        ) : (
          <RunLog task={row.taskId} started={row.started} />
        )}
      </TabsContent>
      <TabsContent value="timeline">
        <Timeline row={row} data={data} />
      </TabsContent>
      <TabsContent value="dependencies">
        <Dependencies row={row} data={data} offline={offline} />
      </TabsContent>
    </Tabs>
  )
}

function Timeline({ row, data }: { row: RunRow; data: Snapshot }) {
  const events = data.events.filter((event) => event.task === row.taskId)
  return (
    <ol aria-label="Run timeline" style={{ listStyle: 'none', padding: 0 }}>
      <li>
        <time>{time(row.started)}</time> Started
      </li>
      {row.ended !== null && (
        <li>
          <time>{time(row.ended)}</time> Ended · {row.state}
        </li>
      )}
      {events.map((event, index) => (
        <li key={index}>
          <time>{time(event.at)}</time> {event.label}
        </li>
      ))}
    </ol>
  )
}

function Dependencies({ row, data, offline }: { row: RunRow; data: Snapshot; offline: boolean }) {
  const matches = data.tasks.filter((task) => task.id === row.taskId)
  if (!matches.length) return <EmptyState title="No dependencies recorded" />
  return <TaskFlow view={viewOf(data, offline)} tasks={data.tasks} matches={matches} />
}
