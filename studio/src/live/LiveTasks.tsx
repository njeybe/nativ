import { Archive, List, SearchX } from 'lucide-react'
import { Button } from '../components/ui/Button'
import { Card } from '../components/ui/Card'
import { DashboardSearch } from '../components/ui/DashboardSearch'
import { EmptyState } from '../components/ui/EmptyState'
import { TaskBoard, statusWords } from './tasks/TaskBoard'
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

const filters: [Filter, string][] = [
  ['All', 'All tasks'],
  ['Blocked', 'Paused'],
  ['Running', 'In progress'],
  ['Done', 'Finished'],
]

export function LiveTasks({ view, filter, milestone, tab, query, setQuery, onChange }: Props) {
  const { data } = view
  const selected = data.milestones.find((m) => m.id === milestone)
  const q = query.trim().toLowerCase().replace(/^#/, '')
  // Search also reaches the technical fields, so a model or task number still finds its task.
  function technicalFields(task: Work) {
    if (task.status === 'Queued') return [task.id, task.title, label(task.role), task.planned ?? '']
    const active = data.lanes.filter((l) => l.task === task.id)
    const finished = data.past.filter((p) => p.task === task.id)
    const models = [...active, ...finished].map((l) => l.model ?? '')
    return [task.id, task.title, label(task.role), ...models]
  }
  const tasks = data.tasks.filter((t) => !milestone || t.milestone === milestone)
  const matches = tasks.filter(
    (t) =>
      (filter === 'All' || t.status === filter) &&
      [t.outcomeTitle ?? '', statusWords(t), ...technicalFields(t)].some((value) =>
        value.toLowerCase().includes(q),
      ),
  )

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
          <p>No tasks have been added to this project.</p>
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

  // The milestone's plain outcome name heads the panel; without one, a plain fallback.
  const heading = selected?.outcomeName ?? 'Project tasks'
  return (
    <div className="dashboard task-board">
      <div className="task-toolbar">
        <div className="task-filters" role="group" aria-label="Show tasks">
          {filters.map(([value, text]) => (
            <Button key={value} aria-pressed={filter === value} onClick={() => onChange(value, milestone, tab)}>
              {text}
            </Button>
          ))}
        </div>
        {tab !== 'worktrees' && (
          <DashboardSearch
            label="Search tasks, agents, models"
            placeholder="Search tasks, agents, models"
            query={query}
            setQuery={setQuery}
            shortcut="/"
          />
        )}
      </div>
      <Card className="tasks">
        <h2>{heading}</h2>
        {matches.length ? (
          <TaskBoard view={view} rows={matches} />
        ) : (
          empty()
        )}
      </Card>
    </div>
  )
}
