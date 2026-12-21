import { ArrowUpRight, CheckCheck, Clock3, History } from 'lucide-react'
import { snapshotMinute, lastVisitMinute, time, type RunEvent } from '../data/tasks'
import type { Studio } from '../studio'
import { Button } from './ui/Button'
import { ActiveAgents } from './overview/ActiveAgents'
import { ReleaseProgress } from './overview/ReleaseProgress'
import { BlockedTask } from './overview/BlockedTask'
import { WorkFeed } from './overview/WorkFeed'

function sinceLastVisit(events: RunEvent[]) {
  const changes = events.filter(([minute]) => minute > lastVisitMinute)
  const started = changes.filter(([, , label]) => label === 'Started work').length
  const finished = changes.filter(([, , label]) => label === 'Task completed').length
  return (
    [
      started && `${started} run${started === 1 ? '' : 's'} started`,
      finished && `${finished} task${finished === 1 ? '' : 's'} completed`,
    ]
      .filter(Boolean)
      .join(', ') || 'No tasks started or finished'
  )
}

export function Overview({ studio }: { studio: Studio }) {
  const { complete, offline, events, navigate } = studio
  const snapshot = time(snapshotMinute)
  return (
    <div className="dashboard overview">
      <div className="checkin">
        <Button className="changes" onClick={() => navigate('Activity')}>
          {offline ? <Clock3 size={16} /> : <History size={16} />}
          <span>
            {offline ? (
              <>
                Snapshot from <time>{snapshot}</time>
              </>
            ) : complete ? (
              <>
                Release completed at <time>{snapshot}</time>
              </>
            ) : (
              <>
                {sinceLastVisit(events)} since <time>{time(lastVisitMinute)}</time>
              </>
            )}
          </span>
          <ArrowUpRight size={15} />
        </Button>
        {!offline && (
          <span className="decisions">
            <CheckCheck size={17} /> No pending decisions
          </span>
        )}
      </div>
      <ActiveAgents studio={studio} />
      <ReleaseProgress studio={studio} />
      <WorkFeed studio={studio} />
      <BlockedTask studio={studio} />
    </div>
  )
}
