import { ArrowRight, CircleCheck, OctagonAlert } from 'lucide-react'
import type { Studio } from '../../studio'
import { Mark } from '../Mark'
import { Button } from '../ui/Button'
import { Card } from '../ui/Card'

export function BlockedTask({ studio }: { studio: Studio }) {
  const blocked = studio.tasks.filter((task) => task.status === 'Blocked')
  const task = blocked[0]
  if (!task) {
    return (
      <Card className="clear">
        <CircleCheck size={32} />
        <h2>{studio.complete ? 'Release complete' : 'No blocked tasks'}</h2>
        <p>{studio.complete ? 'All checks passed.' : 'Every scheduled task can proceed.'}</p>
        <Button variant="link" onClick={() => studio.navigate('Activity')}>
          Review activity <ArrowRight size={16} />
        </Button>
      </Card>
    )
  }
  const multiple = blocked.length > 1
  return (
    <Card
      className="warning"
      onClick={() => (multiple ? studio.navigate('Tasks', 'Blocked') : studio.open(task))}
    >
      <span className="blocker-heading">
        <OctagonAlert size={19} />
        {multiple ? blocked.length + ' blocked tasks' : 'Blocked task'}
        <ArrowRight size={18} />
      </span>
      <span className="blocker-task">
        <b>{task.title}</b> <small>#{task.id}</small>
      </span>
      <span className="blocker-reason">{task.note}</span>
      <span className="blocker-owner">
        <Mark role={task.role} />
        {task.role} <span>{task.model}</span>
      </span>
    </Card>
  )
}
