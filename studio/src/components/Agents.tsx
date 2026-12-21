import { useState } from 'react'
import { Activity, ArrowUpRight, Clock3, OctagonAlert, Search } from 'lucide-react'
import { roles } from '../data/models'
import { release, snapshotMinute, time } from '../data/tasks'
import type { Studio } from '../studio'
import { ActivityLog } from './ActivityLog'
import { AgentDirectory } from './agents/AgentDirectory'
import { NextModels } from './agents/NextModels'
import { RunTimeline } from './agents/RunTimeline'
import { Button } from './ui/Button'
import { Card } from './ui/Card'
import { ChoiceGroup } from './ui/ChoiceGroup'
import { Input } from './ui/Input'
import { Select } from './ui/Select'
import { Tabs, TabsList, TabsTrigger, TabsContent } from './ui/shadcn/Tabs'

const durations = ['10m', '15m', '30m'] as const
type Duration = (typeof durations)[number]
const minutes: Record<Duration, number> = { '10m': 10, '15m': 15, '30m': 30 }

export function Agents({ studio }: { studio: Studio }) {
  const [tab, setTab] = useState('timeline')
  const [duration, setDuration] = useState<Duration>('15m')
  const [query, setQuery] = useState('')
  const runs = studio.tasks.filter((task) => task.status === 'Running' || task.status === 'Blocked')
  const blocked = runs.filter((task) => task.status === 'Blocked').length
  const onTimeline = tab === 'timeline'

  return (
    <div className="dashboard agent-board">
      <div className="agent-summary">
        {studio.offline ? (
          <span>
            <Clock3 size={16} />
            Snapshot from {time(snapshotMinute)}
          </span>
        ) : (
          <>
            <span className="Running">
              <Activity size={16} />
              {runs.length - blocked} running
            </span>
            <span className="Blocked">
              <OctagonAlert size={16} />
              {blocked} blocked
            </span>
          </>
        )}
        <Button onClick={() => studio.navigate('Tasks')}>
          Release {release} <ArrowUpRight size={15} />
        </Button>
      </div>
      <Card className="roster">
        <Tabs value={tab} onValueChange={setTab}>
          <header>
            <TabsList variant="line" aria-label="Agent views">
              <TabsTrigger value="timeline">
                {studio.offline ? 'Saved runs' : 'Run timeline'}
              </TabsTrigger>
              <TabsTrigger value="directory">
                Directory <span>{roles.length}</span>
              </TabsTrigger>
            </TabsList>
            {!onTimeline && (
              <Input
                type="search"
                label="Search directory"
                layout="hiddenLabel"
                icon={<Search size={17} />}
                placeholder="Search agents, models or tasks"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
            )}
            {onTimeline && !!runs.length && (
              <>
                <ChoiceGroup
                  compact
                  label="Timeline duration"
                  options={durations}
                  value={duration}
                  onChange={setDuration}
                />
                <Select
                  className="small-duration"
                  label="Timeline duration"
                  layout="hiddenLabel"
                  value={duration}
                  onChange={(event) => setDuration(durations[event.target.selectedIndex])}
                >
                  {durations.map((option) => (
                    <option key={option} value={option}>
                      {minutes[option]} min
                    </option>
                  ))}
                </Select>
              </>
            )}
          </header>
          <TabsContent value="timeline">
            <RunTimeline tasks={runs} studio={studio} minutes={minutes[duration]} />
          </TabsContent>
          <TabsContent value="directory">
            <AgentDirectory studio={studio} query={query} clear={() => setQuery('')} />
          </TabsContent>
        </Tabs>
      </Card>
      {onTimeline && (
        <div className="agent-extras">
          <ActivityLog studio={studio} compact />
          <NextModels roles={[...new Set(runs.map((task) => task.role))]} studio={studio} />
        </div>
      )}
    </div>
  )
}
