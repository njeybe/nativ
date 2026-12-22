import { inbox } from './inbox'
import { ArrowRight, CircleCheck, BellDot } from 'lucide-react'
import { Button } from '../components/ui/Button'
import { Card } from '../components/ui/Card'
import { ListRow } from '../components/ui/ListRow'
import { Progress } from './Progress'
import { Runs } from './Runs'
import { LiveActivity } from './LiveActivity'
import { changes } from './summary'
import type { Snapshot } from './contract'
import type { View } from './view'

export function Overview({ view, baseline }: { view: View; baseline?: Snapshot }) {
  const { data, open, navigate } = view
  const { count, tooltip } = inbox(data)
  const blocked = data.tasks.filter((t) => t.status === 'Blocked')
  const queued = data.tasks.filter((t) => t.status === 'Queued' && t.milestone === data.active)
  return (
    <div className="monitor-grid">
      <Progress view={view} />
      <Card className={'check-in' + (count ? ' pending' : '')}>
        <header>
          <h2>Needs you</h2>
          <strong title={tooltip}>{count}</strong>
        </header>
        <Button className="request-link" title={tooltip} onClick={() => open({ kind: 'requests' })}>
          {count ? <BellDot size={19} /> : <CircleCheck size={19} />}
          <span className="grow">
            {count ? (count === 1 ? 'Review request' : 'Review requests') : 'No decisions waiting'}
          </span>
          <ArrowRight size={17} />
        </Button>
        <Button className="since" onClick={() => navigate('Activity')}>
          <small>Since you last checked</small>
          <b>{changes(baseline, data)}</b>
        </Button>
      </Card>
      <Runs view={view} compact />
      <Card className="work-queue">
        <header>
          <h2>{blocked.length ? 'Blocked tasks' : 'Up next'}</h2>
          <Button
            variant="link"
            onClick={() =>
              blocked.length ? navigate('Tasks', 'Blocked', '') : navigate('Tasks', 'Queued')
            }
          >
            Tasks <ArrowRight size={16} />
          </Button>
        </header>
        {(blocked.length ? blocked : queued).slice(0, 3).map((t) => (
          <ListRow
            key={t.id}
            description={t.reason ?? (t.waiting.length ? 'Waiting on ' + t.waiting.join(', ') : t.id)}
            onClick={() => open({ kind: 'task', id: t.id })}
          >
            <b>{t.title}</b>
          </ListRow>
        ))}
        {!blocked.length && !queued.length && <p>The queue is clear.</p>}
      </Card>
      <LiveActivity view={view} compact />
    </div>
  )
}
