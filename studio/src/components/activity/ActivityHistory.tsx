import { useState } from 'react'
import { ArrowUpRight, Clock3, History, X } from 'lucide-react'
import { historyBuckets, matchesEvent, type HistoryEntry } from '../../data/history'
import { lastVisitMinute, release, snapshotMinute, time } from '../../data/tasks'
import type { Studio } from '../../studio'
import { Button } from '../ui/Button'
import { Card } from '../ui/Card'
import { FilterSelect } from '../ui/FilterSelect'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '../ui/shadcn/Tabs'
import { EventChart } from './EventChart'
import { HistoryFeed } from './HistoryFeed'
import { AgentFilter } from './AgentFilter'

interface Props {
  studio: Studio
  entries: HistoryEntry[]
  query: string
  clear?: () => void
}

export function ActivityHistory({ studio, entries, query, clear }: Props) {
  const [tab, setTab] = useState('all')
  const [agent, setAgent] = useState('')
  const [period, setPeriod] = useState<number>()
  const recent = entries.filter((entry) => entry.minute > lastVisitMinute)
  const agents = [...new Set(entries.map((entry) => entry.task.role))]
  const searched = entries.filter((entry) => matchesEvent(entry, query))
  const byAgent = searched.filter((entry) => !agent || entry.task.role === agent)
  const byType = (entry: HistoryEntry) => tab === 'all' || entry.state === 'Blocked'
  const buckets = historyBuckets(byAgent.filter(byType))
  const range = period === undefined ? undefined : buckets[period]
  const inPeriod = ({ minute }: HistoryEntry) => !range || (minute >= range.start && minute <= range.end)
  const matches = byAgent.filter(inPeriod)
  const failures = matches.filter((entry) => entry.state === 'Blocked')
  const totals = searched.filter(inPeriod).filter(byType)
  const filtered = Boolean(query.trim() || agent || range || tab === 'failed')
  function reset() {
    setPeriod(undefined)
    setTab('all')
    setAgent('')
    clear?.()
  }

  return (
    <div className="dashboard activity-board">
      <div className="dashboard-meta">
        {range ? (
          <Button onClick={() => setPeriod(undefined)} aria-label={'Clear time filter ' + range.label}>
            <Clock3 size={16} />
            {range.label}
            <X size={14} />
          </Button>
        ) : studio.offline ? (
          <span>
            <Clock3 size={16} />
            Snapshot from {time(snapshotMinute)}
          </span>
        ) : (
          <span>
            <History size={16} />
            {recent.length} {recent.length === 1 ? 'event' : 'events'} since {time(lastVisitMinute)}
          </span>
        )}
        <Button className="desktop-meta" onClick={() => studio.navigate('Tasks')}>
          Release {release}
          <ArrowUpRight size={15} />
        </Button>
        <FilterSelect
          label="Filter activity by agent"
          value={agent}
          onChange={(e) => setAgent(e.target.value)}
        >
          <option value="">All agents</option>
          {agents.map((role) => (
            <option key={role}>{role}</option>
          ))}
        </FilterSelect>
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
                Failures{' '}
                <span className={failures.length ? 'failure-total' : undefined}>{failures.length}</span>
              </TabsTrigger>
            </TabsList>
          </header>
          <TabsContent value="all">
            <HistoryFeed entries={matches} open={studio.open} filtered={filtered} reset={reset} />
          </TabsContent>
          <TabsContent value="failed">
            <HistoryFeed entries={failures} open={studio.open} filtered failures reset={reset} />
          </TabsContent>
        </Tabs>
      </Card>
      <div className="dashboard-side">
        <EventChart buckets={buckets} selected={period} select={setPeriod} />
        <AgentFilter entries={totals} agents={agents} selected={agent} select={setAgent} />
      </div>
    </div>
  )
}
