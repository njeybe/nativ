import { inbox } from './request-list'
import { ArrowUpRight, BellDot, CircleCheck, Clock3, History } from 'lucide-react'
import { Button } from '../components/ui/Button'
import { Progress } from './Progress'
import { ActiveRuns } from './overview/ActiveRuns'
import { BlockedWork } from './overview/BlockedWork'
import { LiveFeed } from './overview/LiveFeed'
import { changes, stamp, time } from './summary'
import type { Snapshot } from './contract'
import type { View } from './view'

export function Overview({ view, baseline }: { view: View; baseline?: Snapshot }) {
  const { data, offline, open, navigate } = view
  const { count, tooltip } = inbox(data)
  const since = baseline && baseline !== data && baseline.project === data.project ? baseline : undefined
  return (
    <div className="dashboard overview">
      <div className="checkin check-in">
        <Button className="changes since" onClick={() => navigate('Activity')}>
          {offline ? <Clock3 size={16} /> : <History size={16} />}
          <span>
            {offline && <>Saved {stamp(data.at)}</>}
            {!offline && !since && changes(baseline, data)}
            {!offline && since && (
              <>
                {changes(since, data)} since <time>{time(since.at)}</time>
              </>
            )}
          </span>
          <ArrowUpRight size={15} />
        </Button>
        <Button
          className={'decisions request-link' + (count ? ' pending' : '')}
          title={tooltip}
          onClick={() => open({ kind: 'requests' })}
        >
          {count ? <BellDot size={17} /> : <CircleCheck size={17} />}
          <span>Needs you</span>
          <strong title={tooltip}>{count}</strong>
          {offline && <small>saved</small>}
          <span>
            {count ? (count === 1 ? 'Review request' : 'Review requests') : 'No decisions waiting'}
          </span>
        </Button>
      </div>
      <ActiveRuns view={view} />
      <Progress view={view} />
      <LiveFeed view={view} />
      <BlockedWork view={view} />
    </div>
  )
}
