import { useEffect, useState, type ReactNode } from 'react'
import {
  Clock3,
  CloudOff,
  Eye,
  PackageX,
  RefreshCw,
  RotateCw,
  Search,
  Unplug,
  UsersRound,
} from 'lucide-react'
import { Button } from '../components/ui/Button'
import { Card } from '../components/ui/Card'
import { EmptyState } from '../components/ui/EmptyState'
import { ListRow } from '../components/ui/ListRow'
import { Skeleton } from '../components/ui/Skeleton'
import { ApiError } from './client'
import { openWeekReport, readWeek, type WeekState } from './overview/BusinessPanel'
import { RoleGroup, jobOf, type RoleRow } from './models/RoleGroup'
import { inheritedRoles, settingFor } from './summary'
import type { Session } from './contract'
import { goTo, type View } from './view'
import './models/models-page.css'

// Settings → Technical → Providers and keys, where a missing provider is connected.
function openProviders() {
  goTo({
    page: 'Settings',
    tasksTab: 'board',
    filter: 'All',
    technical: 'providers',
    stack: [],
  })
}

const primary = [
  'worker',
  'architect',
  'pm',
  'main',
  'verifier',
  'explorer',
  'researcher',
  'documenter',
  'triage',
]

interface Props {
  view: View
  session: Session
  query: string
  clear: () => void
  refresh: () => unknown
}

interface Reason {
  icon: ReactNode
  title?: string
  text: string
  refresh?: boolean
  connect?: boolean
}

// One precise reason at a time: the Studio signal first, then the generic ones.
function accessReason(session: Session, offline: boolean): Reason | undefined {
  if (offline) return undefined
  if (!session.owner)
    return {
      icon: <Eye size={21} />,
      text: 'Read-only. To change models, run nativ studio in a terminal.',
    }
  if (session.providers === 'failed')
    return {
      icon: <CloudOff size={21} />,
      title: 'Couldn’t load providers.',
      text: 'Assignments are still visible. Model changes are paused.',
      refresh: true,
    }
  if (session.providers === 'none')
    return {
      icon: <Unplug size={21} />,
      title: 'No provider connected.',
      text: 'Choose a provider to connect your first model.',
      connect: true,
    }
  if (session.providers === undefined)
    return { icon: <Clock3 size={21} />, text: 'Checking which models are available.' }
  if (session.canEdit) return undefined
  return {
    icon: <PackageX size={21} />,
    title: 'No models available.',
    text: 'Check providers in the terminal to change models.',
  }
}

function ModelNotice({ reason, refresh }: { reason: Reason; refresh: () => unknown }) {
  return (
    <div className="message model-notice" role="status">
      {reason.icon}
      <span className="grow">
        {reason.title && <b>{reason.title}</b>}
        <span>{reason.text}</span>
      </span>
      {reason.refresh && (
        <Button onClick={() => void refresh()}>
          <RefreshCw size={17} />
          Refresh
        </Button>
      )}
      {reason.connect && (
        <Button variant="link" onClick={openProviders}>
          Providers and keys
        </Button>
      )}
    </div>
  )
}

// A forbidden read means this view has no report; any other failure can be retried.
function failedWeek(error: unknown): WeekState {
  return error instanceof ApiError && error.status === 403
    ? { status: 'unavailable' }
    : { status: 'error' }
}

function money(usd: number) {
  return usd.toLocaleString('en-US', { style: 'currency', currency: 'USD' })
}

function CostLine({ week, onRetry }: { week: WeekState; onRetry: () => void }) {
  if (week.status === 'loading') return <Skeleton label="Loading" rows={1} />
  if (week.status === 'unavailable') return <p>The cost is not available here.</p>
  if (week.status === 'error')
    return (
      <div className="cost-error">
        <p>Couldn’t load the cost.</p>
        <Button variant="link" onClick={onRetry}>
          <RotateCw size={16} /> Try again
        </Button>
      </div>
    )
  const { cost } = week.report
  const unpriced = cost.unpricedRecords > 0 ? 'Some AI use has no price yet.' : ''
  if (cost.usd === null)
    return (
      <ListRow className="cost-line" description={unpriced || undefined} onClick={openWeekReport}>
        <b>No cost estimate is available.</b>
      </ListRow>
    )
  return (
    <ListRow
      className="cost-line"
      description={['Based on recorded use. Your bill may differ.', unpriced].join(' ').trim()}
      onClick={openWeekReport}
    >
      <b>{money(cost.usd)} this week</b>
    </ListRow>
  )
}

export function LiveModels({ view, session, query, clear, refresh }: Props) {
  const { data, offline } = view
  const [week, setWeek] = useState<WeekState>({ status: 'loading' })
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    if (offline) return
    let current = true
    readWeek()
      .then((report) => {
        if (current) setWeek({ status: 'ready', report })
      })
      .catch((error: unknown) => {
        if (current) setWeek(failedWeek(error))
      })
    return () => {
      current = false
    }
  }, [offline, data.at, attempt])

  function retry() {
    setWeek({ status: 'loading' })
    setAttempt((n) => n + 1)
  }

  if (!data.roles.length)
    return (
      <Card>
        <EmptyState title="Model settings unavailable">
          <p>Check model settings in the terminal.</p>
          <Button variant="link" onClick={() => void refresh()}>
            Refresh
          </Button>
        </EmptyState>
      </Card>
    )
  const canEdit = !offline && session.owner && session.canEdit
  const reason = accessReason(session, offline)
  const notice = reason && <ModelNotice reason={reason} refresh={refresh} />
  const open = (role: string) => view.open({ kind: 'model', role })
  const worker = settingFor('worker', data.roles)!
  const fromWorker = (role: string): RoleRow => ({ ...worker, role, inherited: true })
  const set = data.roles.map((setting) => ({ ...setting, inherited: false }))
  const custom = set.filter((row) => !primary.includes(row.role))
  const inherited = inheritedRoles(data).map(fromWorker)
  const all = [...set.filter((row) => primary.includes(row.role)), ...custom, ...inherited]
  const search = query.trim().toLowerCase().replace(/^#/, '')
  const text = (row: RoleRow) =>
    [row.role, jobOf(row.role).name, row.model, row.provider, row.effort].join(' ').toLowerCase()
  const rows = all.filter((row) => text(row).includes(search))
  return (
    <div className="dashboard model-board models">
      <div className="dashboard-meta">
        <span>
          <Clock3 size={16} />
          Future runs only
        </span>
        {canEdit ? (
          <span className="desktop-meta">
            <UsersRound size={16} />
            Project settings
          </span>
        ) : (
          <span className="desktop-meta">
            <Eye size={16} />
            View only
          </span>
        )}
        {session.owner && (
          <Button variant="link" onClick={openProviders}>
            Manage providers
          </Button>
        )}
      </div>
      {notice}
      <Card className="assignments">
        <header>
          <span className="panel-kicker">Models used for new work</span>
          <h2>Which AI does each job?</h2>
        </header>
        {rows.length ? (
          <RoleGroup rows={rows} open={open} />
        ) : (
          <EmptyState icon={<Search />} title="No matching roles">
            <p>Try another search or clear your filters.</p>
            <Button variant="link" onClick={clear}>
              Clear filters
            </Button>
          </EmptyState>
        )}
      </Card>
      <section className="model-cost" aria-labelledby="model-cost-title">
        <h2 id="model-cost-title">Estimated cost</h2>
        <CostLine week={week} onRetry={retry} />
      </section>
    </div>
  )
}
