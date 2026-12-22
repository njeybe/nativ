import { ArrowRight, CircleCheck, OctagonAlert } from 'lucide-react'
import { Button } from '../../components/ui/Button'
import { Card } from '../../components/ui/Card'
import { RoleMark } from '../RoleMark'
import { label } from '../summary'
import type { View } from '../view'

export function BlockedWork({ view }: { view: View }) {
  const { data, navigate, open } = view
  const blocked = data.tasks.filter((t) => t.status === 'Blocked')
  const task = blocked[0]
  if (!task) {
    return (
      <Card className="clear">
        <CircleCheck size={32} />
        <h2>No blocked tasks</h2>
        <p>{data.tasks.length ? 'Every task in the snapshot can proceed.' : 'No tasks yet.'}</p>
        <Button variant="link" onClick={() => navigate('Activity')}>
          Review activity <ArrowRight size={16} />
        </Button>
      </Card>
    )
  }
  const multiple = blocked.length > 1
  const reason = task.reason ?? (task.waiting.length ? 'Waiting on ' + task.waiting.join(', ') : '')
  return (
    <Card
      className="warning"
      onClick={() => (multiple ? navigate('Tasks', 'Blocked', '') : open({ kind: 'task', id: task.id }))}
    >
      <span className="blocker-heading">
        <OctagonAlert size={19} />
        {multiple ? blocked.length + ' blocked tasks' : 'Blocked task'}
        <ArrowRight size={18} />
      </span>
      <span className="blocker-task">
        <b>{task.title}</b> <small>#{task.id}</small>
      </span>
      <span className="blocker-reason">{reason || 'No reason reported'}</span>
      <span className="blocker-owner">
        <RoleMark role={task.role} />
        {label(task.role)}
      </span>
    </Card>
  )
}
