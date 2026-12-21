import { Button } from './ui/Button'
import { SlidersHorizontal, ArrowRight } from 'lucide-react'
import { timeline, time, type Task } from '../data/tasks'
import { assignment } from '../data/models'
import type { Studio } from '../studio'
import { Status } from './Status'
import { Mark } from './Mark'

export function TaskDetail({ task, studio }: { task: Task; studio: Studio }) {
  const entries = studio.complete ? [] : (timeline[task.id] ?? [])
  const { role, status } = task
  return (
    <>
      <header>
        <span className="flex">
          <Mark role={role} />
          <b>{role}</b>
        </span>
        <Status state={status} />
      </header>
      <h2 id="detail-title">
        {task.title} <small>#{task.id}</small>
      </h2>
      <p>{task.note}</p>
      {entries.length > 0 && (
        <section className="history">
          <h3>Run history</h3>
          {entries
            .slice()
            .reverse()
            .map(([minute, label, type]) => (
              <div className="flex" key={minute}>
                <time>{time(minute)}</time>
                <i className={type} />
                {label}
              </div>
            ))}
        </section>
      )}
      <section>
        <h3>Model assignment</h3>
        <dl>
          {status !== 'Queued' && (
            <div>
              <dt>
                {status === 'Running' ? 'This run' : status === 'Done' ? 'Completed run' : 'Last run'}
              </dt>
              <dd>{task.model}</dd>
            </div>
          )}
          <div>
            <dt>{status === 'Queued' ? 'Planned model' : 'Next run'}</dt>
            <dd>{assignment(role, studio.choices).model}</dd>
          </div>
        </dl>
        <Button variant="secondary" onClick={() => studio.edit(role)}>
          <SlidersHorizontal size={17} />
          {studio.locked ? 'View' : 'Change'} {role} model <ArrowRight size={16} />
        </Button>
      </section>
    </>
  )
}
