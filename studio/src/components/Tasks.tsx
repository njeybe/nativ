import { useState } from 'react'
import { Clock3, Eye, GitFork, Layers, List } from 'lucide-react'
import { dependencyGroups, release, search, snapshotMinute, time, type Filter } from '../data/tasks'
import type { Studio } from '../studio'
import { TaskDependencies } from './tasks/TaskDependencies'
import { TaskList } from './tasks/TaskList'
import { Card } from './ui/Card'
import { FilterSelect } from './ui/FilterSelect'
import { Tabs, TabsContent, TabsList, TabsTrigger } from './ui/shadcn/Tabs'

interface Props {
  studio: Studio
  query: string
  setQuery: (s: string) => void
  filter: Filter
  setFilter: (s: Filter) => void
}

const order = ['Blocked', 'Running', 'Queued', 'Done'] as const

export function Tasks({ studio, query, setQuery, filter, setFilter }: Props) {
  const [view, setView] = useState('list')
  const { tasks, choices, offline } = studio
  const done = tasks.filter((task) => task.status === 'Done').length
  const matches = search(tasks, choices, 'All', query)
  const links = dependencyGroups(tasks, matches, query)
  const waiting = links.reduce((sum, group) => sum + group.waiting.length, 0)
  const rows = order.flatMap((state) =>
    matches.filter((task) => task.status === state && (filter === 'All' || filter === state)),
  )

  return (
    <div className="dashboard task-board">
      <div className="task-summary">
        <span>
          <Layers size={16} /> Release {release}
        </span>
        <div className="completion-strip" aria-hidden="true">
          {tasks.map((task, index) => (
            <i key={task.id} className={index < done ? 'Done' : undefined} />
          ))}
        </div>
        <span>
          {done} of {tasks.length} done
        </span>
        <span className="task-access">
          {offline ? (
            <>
              <Clock3 size={16} /> Snapshot from {time(snapshotMinute)}
            </>
          ) : (
            <>
              <Eye size={16} /> View only
            </>
          )}
        </span>
      </div>
      <Card className="tasks">
        <Tabs value={view} onValueChange={setView}>
          <header>
            <TabsList variant="line" aria-label="Task views">
              <TabsTrigger value="list">
                <List size={18} />
                List
              </TabsTrigger>
              <TabsTrigger value="dependencies">
                <GitFork size={17} />
                Dependencies
              </TabsTrigger>
            </TabsList>
            {view === 'list' ? (
              <FilterSelect
                label="Filter tasks"
                value={filter}
                onChange={(e) => setFilter(e.target.value as Filter)}
              >
                <option value="All">All statuses</option>
                {order.map((state) => (
                  <option key={state} value={state}>
                    {state} ({matches.filter((task) => task.status === state).length})
                  </option>
                ))}
              </FilterSelect>
            ) : (
              <small className="waiting-total">{waiting} waiting</small>
            )}
          </header>
          <TabsContent value="list">
            <TaskList
              studio={studio}
              rows={rows}
              collapseDone={filter === 'All' && !query.trim() && done < tasks.length}
              clear={() => {
                setQuery('')
                setFilter('All')
              }}
            />
          </TabsContent>
          <TabsContent value="dependencies">
            <TaskDependencies
              studio={studio}
              links={links}
              query={query}
              clear={() => setQuery('')}
              showList={() => {
                setFilter('All')
                setView('list')
              }}
            />
          </TabsContent>
        </Tabs>
      </Card>
    </div>
  )
}
