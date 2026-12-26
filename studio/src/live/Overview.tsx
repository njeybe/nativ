import { useEffect, useState } from 'react'
import { BellDot, CircleCheck, History } from 'lucide-react'
import { Button } from '../components/ui/Button'
import { ApiError } from './client'
import {
  BusinessPanel,
  openWeekReport,
  readWeek,
  type WeekState,
} from './overview/BusinessPanel'
import { LatestActivity } from './overview/LatestActivity'
import { inbox } from './request-list'
import type { Snapshot } from './contract'
import type { View } from './view'
import './overview/overview.css'

// A forbidden read means this view has no report; any other failure can be retried.
function failedWeek(error: unknown): WeekState {
  return error instanceof ApiError && error.status === 403
    ? { status: 'unavailable' }
    : { status: 'error' }
}

export function Overview({ view }: { view: View; baseline?: Snapshot }) {
  const { data, offline, open } = view
  const { count, tooltip } = inbox(data)
  const [week, setWeek] = useState<WeekState>({ status: 'loading' })
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    if (offline) return
    let current = true
    readWeek()
      .then((report) => current && setWeek({ status: 'ready', report }))
      .catch((error: unknown) => current && setWeek(failedWeek(error)))
    return () => {
      current = false
    }
  }, [offline, data.at, attempt])

  function retry() {
    setWeek({ status: 'loading' })
    setAttempt((n) => n + 1)
  }

  return (
    <div className="dashboard overview">
      <div className="overview-kicker">
        <Button className="weekly-report" onClick={openWeekReport}>
          <History size={17} />
          <span>Weekly report</span>
        </Button>
        <Button
          className={'needs-you request-link' + (count ? ' pending' : '')}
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
