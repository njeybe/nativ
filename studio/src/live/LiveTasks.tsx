import { useState } from 'react'
import { Search } from 'lucide-react'
import { Button } from '../components/ui/Button'
import { Card } from '../components/ui/Card'
import { Input } from '../components/ui/Input'
import { Select } from '../components/ui/Select'
import { ListRow } from '../components/ui/ListRow'
import { EmptyState } from '../components/ui/EmptyState'
import { Status } from '../components/Status'
import { states } from '../data/tasks'
import { label } from './summary'
import type { Filter, View } from './view'
import type { Work } from './contract'

export function LiveTasks({
  view,
  initial,
  scope,
}: {
  view: View
  initial: Filter
  scope?: string
}) {
  const { data, open } = view
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<Filter>(initial)
  const [milestone, setMilestone] = useState(scope ?? data.active ?? '')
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
  const matches = data.tasks.filter(
    (t) =>
      (!milestone || t.milestone === milestone) &&
      (filter === 'All' || t.status === filter) &&
      [t.title, label(t.role), t.role, t.id, modelsFor(t)].some((value) =>
        value?.toLowerCase().includes(q),
      ),
  )
  return (
    <Card className="tasks">
      <Select label="Milestone" value={milestone} onChange={(event) => setMilestone(event.target.value)}>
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
          onChange={(e) => setFilter(e.target.value as Filter)}
        >
          {['All', ...states, 'Dropped'].map((s) => (
            <option key={s}>{s}</option>
          ))}
        </Select>
      </div>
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
      {!matches.length && (
        <EmptyState title={selected?.archived ? 'Milestone archived' : 'No matching tasks'}>
          <Button
            variant="link"
            onClick={() => {
              setQuery('')
              setFilter('All')
              setMilestone('')
            }}
          >
            Show all tasks
          </Button>
        </EmptyState>
      )}
    </Card>
  )
}
