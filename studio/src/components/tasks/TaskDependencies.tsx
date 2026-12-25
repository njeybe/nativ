import { ArrowRight, GitFork, ListChecks, Search } from 'lucide-react'
import { effectiveModel, type Dependency, type Task } from '../../data/tasks'
import type { Studio } from '../../studio'
import { Mark } from '../Mark'
import { Status } from '../Status'
import { Button } from '../ui/Button'
import { EmptyState } from '../ui/EmptyState'
import { ListRow } from '../ui/ListRow'

interface Props {
  studio: Studio
  links: Dependency[]
  query: string
  clear: () => void
  showList: () => void
}

export function TaskDependencies({ studio, links, query, clear, showList }: Props) {
  if (!links.length) {
    return query.trim() ? (
      <EmptyState icon={<Search />} title="No matching dependencies">
        <Button variant="link" onClick={clear}>
          Show all dependencies
        </Button>
      </EmptyState>
    ) : (
      <EmptyState icon={<GitFork />} title="No tasks waiting">
        <Button variant="link" onClick={showList}>
          View tasks <ArrowRight size={16} />
        </Button>
      </EmptyState>
    )
  }

  const taskLink = (task: Task) => (
    <ListRow
      key={task.id}
      className="dependency-row"
      onClick={() => studio.open(task)}
      leading={<Mark role={task.role} />}
      description={task.role + ' · ' + effectiveModel(task, studio.choices)}
      trailing={task.status !== 'Queued' && <Status state={task.status} />}
    >
      <b>{task.title}</b> <span className="task-id">#{task.id}</span>
    </ListRow>
  )

  return (
    <div className="dependencies">
      <div className="dependency-head" aria-hidden="true">
        <span>Prerequisite</span>
        <span>Waiting tasks</span>
      </div>
      {links.map(({ source, waiting }) => (
        <section
          className="dependency-group"
          key={source === 'release-checks' ? source : source.id}
          aria-label={'Waiting on ' + (source === 'release-checks' ? 'release checks' : source.title)}
        >
          {source === 'release-checks' ? (
            <div className="release-checks">
              <ListChecks size={21} />
              <span className="grow">
                <b>Release checks</b>
                <small>All checks must pass</small>
              </span>
            </div>
          ) : (
            taskLink(source)
          )}
          <div className="waiting-tasks">
            {waiting.map((task) => (
              <div className="task-branch" key={task.id}>
                <span className="branch-stem" aria-hidden />
                <span className="sr-only">Waiting task</span>
                {taskLink(task)}
              </div>
            ))}
          </div>
        </section>
      ))}
    </div>
  )
}
