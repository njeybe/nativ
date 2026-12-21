import type { Task } from '../data/tasks'
import { Mark } from './Mark'

export function AgentIdentity({ task }: { task: Task }) {
  return (
    <>
      <Mark role={task.role} />
      <span className="agent-label">
        <b>{task.role}</b>
        <span className="model-name">{task.model}</span>
      </span>
      <span className="agent-task">
        {task.title} <small>#{task.id}</small>
      </span>
    </>
  )
}
