import { useState } from 'react'
import { Search } from 'lucide-react'
import { Button } from '../components/ui/Button'
import { Dialog } from '../components/ui/Dialog'
import { Card } from '../components/ui/Card'
import { Input } from '../components/ui/Input'
import { Select } from '../components/ui/Select'
import { ListRow } from '../components/ui/ListRow'
import { EmptyState } from '../components/ui/EmptyState'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '../components/ui/shadcn/Tabs'
import { TaskFlow } from './TaskFlow'
import { Worktrees } from './Worktrees'
import { Status } from '../components/Status'
import { states } from '../data/tasks'
import { label } from './summary'
import type { Filter, TasksTab, View } from './view'
import type { Work } from './contract'

function AddTask() {
  const [open, setOpen] = useState(false)
  const [feedback, setFeedback] = useState('')
  const command = 'nativ task add "Task title"'
  async function copy() {
    try {
      await navigator.clipboard.writeText(command)
      setFeedback('Command copied.')
    } catch {
      setFeedback('Select the command above and copy it manually.')
    }
  }
  return (
    <>
      <Button
        variant="secondary"
        onClick={() => {
          setFeedback('')
          setOpen(true)
        }}
      >
        Add task
      </Button>
      {open && (
        <Dialog label="Add task" onClose={() => setOpen(false)}>
          <div className="card" style={{ maxWidth: '26rem' }}>
            <h2>Add task</h2>
            <p>
              Ask the architect to plan the task, or run this command in the project on the host. Replace
              the title first.
            </p>
            <p>
              <code style={{ userSelect: 'all' }}>{command}</code>
            </p>
            <div className="flex" style={{ flexWrap: 'wrap' }}>
              <Button variant="secondary" onClick={copy}>
                Copy command
              </Button>
              <Button onClick={() => setOpen(false)}>Done</Button>
            </div>
            <small role="status">{feedback}</small>
          </div>
        </Dialog>
      )}
    </>
  )
}

export function LiveTasks({
  owner,
  view,
  filter,
  milestone,
  tab,
  onChange,
}: {
  owner: boolean
  view: View
  filter: Filter
  milestone: string
  tab: TasksTab
  onChange: (filter: Filter, milestone: string, tab: TasksTab) => void
}) {
  const { data, open } = view
  const [query, setQuery] = useState('')
  const selected = data.milestones.find((m) => m.id === milestone)
  const q = query.trim().toLowerCase().replace(/^#/, '')
  function modelsFor(task: Work) {
    if (task.status === 'Queued') return task.planned
    const active = data.lanes.filter(
      (l) => l.task === task.id && (task.status !== 'Running' || l.state !== 'Waiting'),
    )
    // Finished runs only describe tasks that are no longer running.
    const finished = task.status === 'Running' ? [] : data.past.filter((p) => p.task === task.id)
    const models = [...active, ...finished].map((l) => l.model).filter(Boolean)
    return [...new Set(models)].join(', ')
  }
  const tasks = data.tasks.filter((t) => !milestone || t.milestone === milestone)
  const matches = tasks.filter(
    (t) =>
      (filter === 'All' || t.status === filter) &&
      [t.title, label(t.role), t.role, t.id, modelsFor(t)].some((value) =>
        value?.toLowerCase().includes(q),
      ),
  )
  const controls = (
    <>
      <Select
        label="Milestone"
        value={milestone}
        onChange={(event) => onChange(filter, event.target.value, tab)}
      >
        <option value="">All milestones</option>
        {data.milestones.map((m) => (
          <option key={m.id} value={m.id}>
            {m.id} · {m.name}
            {m.archived ? ' (archived)' : ''}
          </option>
        ))}
      </Select>
      <div className="task-search">
        <Input
          label="Find a task, agent or model"
          type="search"
          id="find"
          layout="hiddenLabel"
          placeholder="Search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          icon={<Search size={17} />}
        />
        <Select
          label="Filter tasks"
          layout="hiddenLabel"
          value={filter}
          onChange={(e) => onChange(e.target.value as Filter, milestone, tab)}
        >
          {['All', ...states, 'Dropped'].map((s) => (
            <option key={s}>{s}</option>
          ))}
        </Select>
      </div>
    </>
  )
  const empty = (
    <EmptyState title={selected?.archived ? 'Milestone archived' : 'No matching tasks'}>
      <Button
        variant="link"
        onClick={() => {
          setQuery('')
          onChange('All', '', tab)
        }}
      >
        Show all tasks
      </Button>
    </EmptyState>
  )
  return (
    <Card className="tasks">
      <Tabs value={tab} onValueChange={(next) => onChange(filter, milestone, next as TasksTab)}>
        <header style={{ flexWrap: 'wrap' }}>
          <TabsList variant="line" aria-label="Tasks">
            <TabsTrigger value="board">Board</TabsTrigger>
            <TabsTrigger value="flow">Flow</TabsTrigger>
            <TabsTrigger value="worktrees">Worktrees</TabsTrigger>
          </TabsList>
          {owner && !view.offline && tab !== 'worktrees' && <AddTask />}
        </header>
        {tab !== 'worktrees' && controls}
        <TabsContent value="board">
          <small>
            {matches.length} matching · {data.milestones.filter((m) => m.completed).length} of{' '}
            {data.milestones.length} milestones complete
          </small>
          {matches.map((t) => {
            const model = modelsFor(t)
            const detail = t.reason ?? (t.waiting.length ? 'Waiting on ' + t.waiting.join(', ') : model)
            return (
              <ListRow
                key={t.id}
                onClick={() => open({ kind: 'task', id: t.id })}
                description={[t.id, label(t.role), detail].filter(Boolean).join(' · ')}
                trailing={t.status === 'Dropped' ? <small>Dropped</small> : <Status state={t.status} />}
              >
                <b>{t.title}</b>
              </ListRow>
            )
          })}
          {!matches.length && empty}
        </TabsContent>
        <TabsContent value="flow">
          {matches.length ? <TaskFlow view={view} tasks={tasks} matches={matches} /> : empty}
        </TabsContent>
        <TabsContent value="worktrees">
          {!owner || view.offline ? (
            <p role="status">
              {view.offline
                ? 'Reconnect to view worktrees.'
                : 'Viewer access. Only an owner can view worktrees.'}
            </p>
          ) : (
            <Worktrees view={view} />
          )}
        </TabsContent>
      </Tabs>
    </Card>
  )
}
