import { useState, type ReactNode } from 'react'
import {
  ArrowRight,
  Clock3,
  CloudOff,
  Eye,
  PackageX,
  RefreshCw,
  Search,
  Unplug,
  UsersRound,
} from 'lucide-react'
import { Button } from '../components/ui/Button'
import { Card } from '../components/ui/Card'
import { EmptyState } from '../components/ui/EmptyState'
import { FilterSelect } from '../components/ui/FilterSelect'
import { Tabs, TabsList, TabsTrigger, TabsContent } from '../components/ui/shadcn/Tabs'
import { RoleMark } from './RoleMark'
import { RoleGroup, EffortBars, type RoleRow } from './models/RoleGroup'
import { ProviderCounts, providerCounts } from './models/ProviderCounts'
import { inheritedRoles, label, settingFor } from './summary'
import type { Session } from './contract'
import { goTo, type View } from './view'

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

const groups = ['Subagents', 'Agents'] as const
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
          Manage providers
        </Button>
      )}
    </div>
  )
}

function DefaultCard({ row, count, canEdit, open }: DefaultProps) {
  return (
    <Card className="default-model" onClick={() => open('worker')}>
      <span className="default-title">
        <RoleMark role="worker" />
        Worker default
      </span>
      <span className="default-choice">
        <b>{row.model ?? 'Provider default'}</b>
        <EffortBars effort={row.effort} />
      </span>
      <span className="inheritance-count">
        {count} {count === 1 ? 'subagent uses' : 'subagents use'} this default.
      </span>
      <span className="link">
        {canEdit ? 'Edit' : 'View'} default <ArrowRight size={16} />
      </span>
    </Card>
  )
}

interface DefaultProps {
  row: RoleRow
  count: number
  canEdit: boolean
  open: (role: string) => void
}

export function LiveModels({ view, session, query, clear, refresh }: Props) {
  const { data, offline } = view
  const [group, setGroup] = useState<string>('Subagents')
  const [provider, setProvider] = useState('')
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
    [row.role, label(row.role), row.model, row.provider, row.effort].join(' ').toLowerCase()
  const tabRows = (name: string) =>
    name === 'Agents' ? set.filter((row) => primary.includes(row.role)) : [...custom, ...inherited]
  const members = search ? all : tabRows(group)
  const matches = members.filter((row) => text(row).includes(search))
  const counts = providerCounts(
    [...data.models.map((m) => m.provider), ...all.map((row) => row.provider)],
    matches,
  )
  const rows = matches.filter((row) => !provider || row.provider === provider)
  const agents = rows.filter((row) => primary.includes(row.role))
  const customRows = rows.filter((row) => !row.inherited && !primary.includes(row.role))
  const inheritedRows = rows.filter((row) => row.inherited)
  const showDefault = group === 'Subagents' && !search
  const list = rows.length ? (
    <>
      {notice}
      {!!agents.length && <RoleGroup title="Agents" rows={agents} canEdit={canEdit} open={open} />}
      {!!customRows.length && (
        <RoleGroup title="Custom" rows={customRows} canEdit={canEdit} open={open} />
      )}
      {(!!inheritedRows.length || (showDefault && !provider)) && (
        <RoleGroup title="From Worker" rows={inheritedRows} canEdit={canEdit} open={open} inherited />
      )}
    </>
  ) : (
    <>
      {notice}
      <EmptyState icon={<Search />} title="No matching roles">
        <p>Try another search or clear your filters.</p>
        <Button
          variant="link"
          onClick={() => {
            setProvider('')
            clear()
          }}
        >
          Clear filters
        </Button>
      </EmptyState>
    </>
  )
  const body: ReactNode = search ? (
    <>
      <header>
        <h2>
          Matching roles <span className="agent-count">{rows.length}</span>
        </h2>
      </header>
      {list}
    </>
  ) : (
    <Tabs
      value={group}
      onValueChange={(value) => {
        setGroup(value)
        setProvider('')
      }}
    >
      <header>
        <TabsList variant="line" aria-label="Role group">
          {groups.map((name) => (
            <TabsTrigger value={name} key={name}>
              {name}
              <span>{tabRows(name).length}</span>
            </TabsTrigger>
          ))}
        </TabsList>
      </header>
      {groups.map((name) => (
        <TabsContent value={name} key={name}>
          {group === name && list}
        </TabsContent>
      ))}
    </Tabs>
  )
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
        <FilterSelect
          label="Filter roles by provider"
          value={provider}
          onChange={(e) => setProvider(e.target.value)}
        >
          <option value="">All providers</option>
          {counts.map(({ name }) => (
            <option key={name}>{name}</option>
          ))}
        </FilterSelect>
      </div>
      <Card className="assignments">{body}</Card>
      <div className="dashboard-side">
        {showDefault && (
          <DefaultCard
            row={fromWorker('worker')}
            count={inherited.length}
            canEdit={canEdit}
            open={open}
          />
        )}
        <ProviderCounts counts={counts} selected={provider} select={setProvider} />
      </div>
    </div>
  )
}
