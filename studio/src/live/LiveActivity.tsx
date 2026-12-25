import { useState } from 'react'
import { ArrowUpRight, Clock3, History, Search, X } from 'lucide-react'
import { icons } from '../components/Status'
import { Button } from '../components/ui/Button'
import { Card } from '../components/ui/Card'
import { EmptyState } from '../components/ui/EmptyState'
import { FilterSelect } from '../components/ui/FilterSelect'
import { ListRow } from '../components/ui/ListRow'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '../components/ui/shadcn/Tabs'
import { ByAgent } from './activity/ByAgent'
import {
  agentNames,
  buckets as bucketize,
  inBucket,
  mergeHistory,
  narrow,
  sameDay,
  tone,
  type Item,
} from './activity/history'
import { LiveChart } from './activity/LiveChart'
import { label, stamp, time } from './summary'
import type { Snapshot, Verdict } from './contract'
import type { Panel, View } from './view'

export function verdictLabel(v: Verdict) {
  return 'Criterion ' + v.criterion + (v.result === 'pass' ? ' passed' : ' failed')
}

export function verdictActor(v: Verdict) {
  return v.actor ? 'Decided by ' + label(v.actor) : 'Actor unknown'
}

interface Props {
  view: View
  query: string
  setQuery: (query: string) => void
  baseline?: Snapshot
}

function Row({ item, at, panel, open }: { item: Item; at: number; panel?: Panel; open: View['open'] }) {
  const Icon = icons[item.state]
  const moment = sameDay(item.at, at) ? time(item.at) : stamp(item.at)
  const leading = (
    <>
      <time dateTime={new Date(item.at).toISOString()}>{moment}</time>
      <span className="event-icon">
        <Icon size={17} />
      </span>
    </>
  )
  const description = (
    <>
      {item.task && (
        <>
          {item.title} <span className="task-id">{item.task}</span>
        </>
      )}
      <span className="event-role">{item.who}</span>
    </>
  )
  const trailing = <span className="event-owner">{item.who}</span>
  const className = 'event-row ' + tone(item)
  if (panel) {
    return (
      <ListRow
        className={className}
        leading={leading}
        description={description}
        trailing={trailing}
        onClick={() => open(panel)}
      >
        <b>{item.label}</b>
      </ListRow>
    )
  }
  return (
    <div className={'line ' + className}>
      {leading}
      <span className="grow">
        <b>{item.label}</b>
        <small>{description}</small>
      </span>
      {trailing}
      <span />
    </div>
  )
}

function summary(data: Snapshot, baseline: Snapshot | undefined, offline: boolean) {
  if (offline) return 'Saved ' + stamp(data.at)
  const since = baseline && baseline !== data && baseline.project === data.project
  if (!since) return 'First check-in in this browser'
  const count = data.events.filter((event) => event.at > baseline.at).length
  return count + (count === 1 ? ' event' : ' events') + ' since ' + time(baseline.at)
}

export function LiveActivity({ view, query, setQuery, baseline }: Props) {
  const { data, open, offline, navigate } = view
  const milestone = data.milestones.find((m) => m.id === data.active)
  const [tab, setTab] = useState('all')
  const [agent, setAgent] = useState('')
  const [period, setPeriod] = useState<number>()
  const items = mergeHistory(data)
  const agents = agentNames(items)
  const searched = narrow(items, { query, agent: '' })
  const byAgent = narrow(items, { query, agent })
  const failuresOnly = tab === 'failed'
  const byTab = (item: Item) => !failuresOnly || item.failed
  const buckets = bucketize(byAgent.filter(byTab), data.at)
  const range = period === undefined ? undefined : buckets[period]
  const matches = byAgent.filter((item) => inBucket(item, range))
  const failures = matches.filter((item) => item.failed)
  const totals = searched.filter((item) => inBucket(item, range)).filter(byTab)
  const panelFor = (item: Item): Panel | undefined => {
    if (item.task && data.tasks.some((task) => task.id === item.task)) {
      return { kind: 'task', id: item.task }
    }
    return item.run ? { kind: 'lane', id: item.run } : undefined
  }
  function reset() {
    setPeriod(undefined)
    setTab('all')
    setAgent('')
    setQuery('')
  }
  function feed(list: Item[]) {
    if (!list.length) return <Empty total={items.length} reset={reset} />
    return (
      <div className="history-feed live-history">
        {list.map((item) => (
          <Row key={item.key} item={item} at={data.at} panel={panelFor(item)} open={open} />
        ))}
      </div>
    )
  }

  return (
    <div className="dashboard activity-board">
      <div className="dashboard-meta">
        {range ? (
          <Button onClick={() => setPeriod(undefined)} aria-label="Clear time filter">
            <Clock3 size={16} />
            {time(range.start)}–{time(range.end)}
            <X size={14} />
          </Button>
        ) : (
          <span>
            {offline ? <Clock3 size={16} /> : <History size={16} />}
            {summary(data, baseline, offline)}
          </span>
        )}
        <div className="meta-end">
          {milestone && (
            <Button variant="link" className="milestone" onClick={() => navigate('Tasks')}>
              {milestone.name}
              <ArrowUpRight size={14} />
            </Button>
          )}
          <FilterSelect
            label="Filter activity by agent"
            value={agent}
            onChange={(e) => setAgent(e.target.value)}
          >
            <option value="">All agents</option>
            {agents.map((name) => (
              <option key={name}>{name}</option>
            ))}
          </FilterSelect>
        </div>
      </div>
      <Card className="activity">
        <Tabs value={tab} onValueChange={setTab}>
          <header>
            <h2>Run history</h2>
            <TabsList aria-label="Activity type">
              <TabsTrigger value="all">
                All <span>{matches.length}</span>
              </TabsTrigger>
              <TabsTrigger value="failed">
                Failures <span className={failures.length ? 'failure-total' : undefined}>{failures.length}</span>
              </TabsTrigger>
            </TabsList>
          </header>
          <TabsContent value="all">{feed(matches)}</TabsContent>
          <TabsContent value="failed">{feed(failures)}</TabsContent>
        </Tabs>
      </Card>
      {items.length > 0 && (
        <div className="dashboard-side">
          <LiveChart buckets={buckets} at={data.at} selected={period} select={setPeriod} />
          <ByAgent items={totals} agents={agents} selected={agent} select={setAgent} />
        </div>
      )}
    </div>
  )
}

function Empty({ total, reset }: { total: number; reset: () => void }) {
  if (!total) {
    return (
      <EmptyState icon={<History />} title="No recent activity">
        <p>New events will appear here.</p>
      </EmptyState>
    )
  }
  return (
    <EmptyState icon={<Search />} title="No matching events">
      <p>Try another search or clear your filters.</p>
      <Button variant="link" onClick={reset}>
        Clear filters
      </Button>
    </EmptyState>
  )
}
