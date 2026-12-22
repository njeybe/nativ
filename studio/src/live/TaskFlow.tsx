import { Status } from '../components/Status'
import { ListRow } from '../components/ui/ListRow'
import type { Work } from './contract'
import type { View } from './view'

type Props = { view: View; tasks: Work[]; matches: Work[] }

export function TaskFlow({ view, tasks, matches }: Props) {
  const byId = new Map(view.data.tasks.map((task) => [task.id, task]))
  const selected = new Set(matches.map((task) => task.id))
  const groups = new Map<string, Work[]>()
  // Keep both ends of a dependency visible when the search matches only one.
  for (const task of tasks) {
    for (const id of task.waiting) {
      if (!selected.has(task.id) && !selected.has(id)) continue
      const waiting = groups.get(id) ?? []
      waiting.push(task)
      groups.set(id, waiting)
    }
  }
  const independent = matches.filter((task) => !task.waiting.length && !groups.has(task.id))

  function row(task: Work) {
    return (
      <ListRow
        key={task.id}
        className="dependency-row"
        description={task.id}
        trailing={task.status === 'Dropped' ? <small>Dropped</small> : <Status state={task.status} />}
        onClick={() => view.open({ kind: 'task', id: task.id })}
      >
        <b>{task.title}</b>
      </ListRow>
    )
  }

  return (
    <div className="dependencies">
      {groups.size > 0 && (
        <div className="dependency-head" aria-hidden="true">
          <span>Prerequisite</span>
          <span>Waiting tasks</span>
        </div>
      )}
      {Array.from(groups, ([id, waiting]) => {
        const source = byId.get(id)
        return (
          <section
            className="dependency-group"
            key={id}
            aria-label={'Waiting on ' + (source?.title ?? id)}
          >
            {source ? row(source) : <span>{id} · Outside the current snapshot</span>}
            <div className="waiting-tasks">
              {waiting.map((task) => (
                <div className="task-branch" key={task.id}>
                  <span className="branch-stem" aria-hidden />
                  <span className="sr-only">Waiting task</span>
                  {row(task)}
                </div>
              ))}
            </div>
          </section>
        )
      })}
      {independent.length > 0 && (
        <section>
          <h3>No pending dependencies</h3>
          {independent.map(row)}
        </section>
      )}
    </div>
  )
}
