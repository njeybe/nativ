import { Archive, ChevronDown, CircleCheck, GitBranch, GitFork, Layers, List, SearchX } from 'lucide-react'
import { Button } from '../components/ui/Button'
import { Card } from '../components/ui/Card'
import { EmptyState } from '../components/ui/EmptyState'
import { FilterSelect } from '../components/ui/FilterSelect'
import { Select } from '../components/ui/Select'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '../components/ui/shadcn/Tabs'
import { TaskFlow } from './TaskFlow'
import { Worktrees } from './Worktrees'
import { AddTask } from './tasks/AddTask'
import { TaskBoard } from './tasks/TaskBoard'
import { label } from './summary'
import type { Work } from './contract'
import type { Filter, TasksTab, View } from './view'

type Props = {
  owner: boolean
  view: View
  filter: Filter
  milestone: string
  tab: TasksTab
  query: string
  setQuery: (query: string) => void
  onChange: (filter: Filter, milestone: string, tab: TasksTab) => void
}

const statuses = ['Blocked', 'Running', 'Queued', 'Done', 'Dropped']

function Scope({ view, milestone, tasks, add, pick }: {
  view: View
  milestone: string
  tasks: Work[]
  add: boolean
  pick: (milestone: string) => void
}) {
  const counted = tasks.filter((task) => task.status !== 'Dropped')
  const done = counted.filter((task) => task.status === 'Done').length
  return (
    <div className="task-summary live-scope">
      <div className="dashboard-filter milestone-picker">
        <Layers size={17} />
        <Select
          label="Milestone"
          layout="hiddenLabel"
          value={milestone}
          onChange={(event) => pick(event.target.value)}
        >
          <option value="">All milestones</option>
          {view.data.milestones.map((m) => (
            <option key={m.id} value={m.id}>
              {m.id} · {m.name}
              {m.archived ? ' (archived)' : ''}
            </option>
          ))}
        </Select>
        <ChevronDown size={15} />
      </div>
      {counted.length > 0 && (
        <>
          <div className="completion-strip" aria-hidden="true">
            {counted.map((task, index) => (
              <i key={task.id} className={index < done ? 'Done' : undefined} />
            ))}
          </div>
          <span className="scope-count">
            {done} of {counted.length} done
          </span>
        </>
      )}
      {add && <div className="scope-add"><AddTask /></div>}
    </div>
  )
}

export function LiveTasks({ owner, view, filter, milestone, tab, query, setQuery, onChange }: Props) {
  const { data } = view
  const selected = data.milestones.find((m) => m.id === milestone)
  const q = query.trim().toLowerCase().replace(/^#/, '')
  function modelsFor(task: Work) {
    if (task.status === 'Queued') return task.planned ?? ''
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
        value.toLowerCase().includes(q),
      ),
  )
  const counted = tasks.filter((t) => t.status !== 'Dropped')
  const allComplete = counted.length > 0 && counted.every((t) => t.status === 'Done')
  const collapseDone = filter === 'All' && !q && !allComplete

  function clear() {
    setQuery('')
    onChange('All', milestone, tab)
  }

  function showAll() {
    setQuery('')
    onChange('All', '', tab)
  }

  function empty() {
    if (selected?.archived && !tasks.length) {
      return (
        <EmptyState icon={<Archive />} title="Milestone archived">
          <p>No tasks from this milestone are in the snapshot.</p>
          <Button variant="secondary" onClick={showAll}>
            Show all tasks
          </Button>
        </EmptyState>
      )
    }
    if (!tasks.length && filter === 'All' && !q) {
      return (
        <EmptyState icon={<List />} title="No tasks yet">
          <p>Ask the architect to plan your first task.</p>
        </EmptyState>
      )
    }
    return (
      <EmptyState icon={<SearchX />} title="No matching tasks">
        <p>Try another search or clear your filters.</p>
        <Button variant="secondary" onClick={clear}>
          Clear filters
        </Button>
      </EmptyState>
    )
  }

  const browsing = tab !== 'worktrees'
  const canAdd = owner && !view.offline
  return (
    <div className="dashboard task-board">
      {!browsing && (
        <p className="project-worktrees">
          <GitFork size={16} /> Project worktrees
        </p>
      )}
      {browsing && (
        <Scope
          view={view}
          milestone={milestone}
          tasks={tasks}
          add={canAdd}
          pick={(next) => onChange(filter, next, tab)}
        />
      )}
      <Card className="tasks">
        <Tabs value={tab} onValueChange={(next) => onChange(filter, milestone, next as TasksTab)}>
          <header className="live-tasks-head">
            <TabsList variant="line" aria-label="Tasks">
              <TabsTrigger value="board">
                <List size={18} />
                Board
              </TabsTrigger>
              <TabsTrigger value="flow">
                <GitFork size={17} />
                Flow
              </TabsTrigger>
              <TabsTrigger value="worktrees">
                <GitBranch size={17} />
                Worktrees
              </TabsTrigger>
            </TabsList>
            {browsing && (
              <FilterSelect
                label="Filter tasks"
                value={filter}
                data-active={filter === 'All' ? undefined : ''}
                onChange={(e) => onChange(e.target.value as Filter, milestone, tab)}
              >
                <option value="All">All statuses</option>
                {statuses.map((s) => (
                  <option key={s}>{s}</option>
                ))}
              </FilterSelect>
            )}
          </header>
          <TabsContent value="board">
            {allComplete && matches.length > 0 && (
              <p className="all-complete">
                <CircleCheck size={17} /> All tasks complete
              </p>
            )}
            {matches.length ? (
              <TaskBoard view={view} rows={matches} models={modelsFor} collapseDone={collapseDone} />
            ) : (
              empty()
            )}
          </TabsContent>
          <TabsContent value="flow">
            {matches.length ? <TaskFlow view={view} tasks={tasks} matches={matches} /> : empty()}
          </TabsContent>
          <TabsContent value="worktrees">
            {view.offline ? (
              <EmptyState icon={<GitBranch />} title="Reconnect to view worktrees." />
            ) : !owner ? (
              <EmptyState icon={<GitBranch />} title="Read-only. To view worktrees, run nativ studio in a terminal.">
                <p>You can still browse Board and Flow.</p>
              </EmptyState>
            ) : (
              <Worktrees view={view} />
            )}
          </TabsContent>
        </Tabs>
      </Card>
    </div>
  )
}
