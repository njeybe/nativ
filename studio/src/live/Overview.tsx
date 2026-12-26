import { BellDot, CircleCheck, History } from 'lucide-react'
import { Button } from '../components/ui/Button'
import { BusinessPanel, openWeekReport } from './overview/BusinessPanel'
import { LatestActivity } from './overview/LatestActivity'
import { inbox } from './request-list'
import type { View } from './view'
import { useWeek } from './week-report'
import './overview/overview.css'

export function Overview({ view }: { view: View }) {
  const { data, offline, open } = view
  const { count, tooltip } = inbox(data)
  const { week, retry } = useWeek(offline, data.at)

  return (
    <div className="dashboard overview">
      <div className="overview-kicker">
        <Button className="weekly-report" onClick={openWeekReport}>
          <History size={17} />
          <span>Weekly report</span>
        </Button>
        <Button
          className={'needs-you request-link' + (count ? ' pending' : '')}
          data-opener="needs-you-button"
          title={tooltip}
          onClick={() => open({ kind: 'requests' })}
        >
          {count ? <BellDot size={17} /> : <CircleCheck size={17} />}
          <span>Needs you</span>
          <strong>{count}</strong>
        </Button>
      </div>
      <BusinessPanel
        data={data}
        week={offline ? { status: 'unavailable' } : week}
        view={view}
        onRetry={retry}
      />
      <LatestActivity view={view} />
    </div>
  )
}
