import { effectiveModel, snapshotMinute, timeline, type Task } from '../../data/tasks'
import type { Studio } from '../../studio'
import { Mark } from '../Mark'
import { Status } from '../Status'
import { ListRow } from '../ui/ListRow'

function progress(task: Task) {
  if (task.status === 'Done') return
  if (task.status === 'Queued') {
    if (task.waitsFor === 'release-checks') return 'After checks'
    if (task.waitsFor !== undefined) return 'After #' + task.waitsFor
    return
  }
  const steps = timeline[task.id]
  if (!steps?.length) return
  if (task.status === 'Running') return snapshotMinute - steps[0][0] + ' min'
  const failures = steps.filter(([, , type]) => type === 'fail').length
  if (failures) return failures + (failures === 1 ? ' failure' : ' failures')
}

export function TaskRow({ task, studio }: { task: Task; studio: Studio }) {
  const latest = timeline[task.id]?.at(-1)
  const update = task.status === 'Running' || task.status === 'Blocked' ? latest?.[1] : task.note
  const detail = progress(task)

  return (
    <ListRow
      className="task-row"
      onClick={() => studio.open(task)}
      description={studio.complete ? undefined : update}
      trailing={
        <>
          <span className="task-role">
            <Mark role={task.role} />
            {task.role}
          </span>
          <span className="task-model">{effectiveModel(task, studio.choices)}</span>
          <span className="task-status">
            <Status state={task.status} />
            {detail && <small>{detail}</small>}
          </span>
        </>
      }
    >
      <b>{task.title}</b> <span className="task-id">#{task.id}</span>
    </ListRow>
  )
}
