import { useState } from 'react'
import { Activity, ArrowUpRight, Clock3, OctagonAlert, Search } from 'lucide-react'
import { Button } from '../components/ui/Button'
import { Card } from '../components/ui/Card'
import { ChoiceGroup } from '../components/ui/ChoiceGroup'
import { Input } from '../components/ui/Input'
import { Select } from '../components/ui/Select'
import { Tabs, TabsList, TabsTrigger, TabsContent } from '../components/ui/shadcn/Tabs'
import { LiveDirectory, directoryRoles } from './agents/LiveDirectory'
import { LiveNextModels } from './agents/LiveNextModels'
import { LiveTimeline } from './agents/LiveTimeline'
import { windows, type Window } from './agents/runSpans'
import { LiveFeed } from './overview/LiveFeed'
import { stamp } from './summary'
import type { View } from './view'

const choices = windows.map((w) => w + 'm')

function Summary({ view }: { view: View }) {
  const { data, offline, navigate } = view
  const running = data.lanes.filter((l) => l.state === 'Working' || l.state === 'Checking').length
  const blocked = data.tasks.filter((t) => t.status === 'Blocked').length
  const milestone = data.milestones.find((m) => m.id === data.active)
  return (
    <div className="run-summary">
      {offline ? (
        <span>
          <Clock3 size={16} /> Saved {stamp(data.at)}
        </span>
      ) : (
        <>
          <span>
            <Activity size={16} /> {running} running
          </span>
          {blocked > 0 && (
            <Button variant="link" className="blocked" onClick={() => navigate('Tasks', 'Blocked', '')}>
              <OctagonAlert size={16} />
              {blocked} blocked {blocked === 1 ? 'task' : 'tasks'}
            </Button>
          )}
        </>
      )}
      {milestone && (
        <Button variant="link" className="milestone" onClick={() => navigate('Tasks')}>
          {milestone.name}
          <ArrowUpRight size={14} />
        </Button>
      )}
    </div>
  )
}

export function Runs({ view, canEdit }: { view: View; canEdit: boolean }) {
  const [tab, setTab] = useState('timeline')
  const [query, setQuery] = useState('')
  const { agents, subagents } = directoryRoles(view.data)
  const onTimeline = tab === 'timeline'
  const [minutes, setMinutes] = useState<Window>(15)
  const choose = (value: string) => setMinutes(parseInt(value) as Window)
  return (
    <div className="dashboard agent-board">
      <Summary view={view} />
      <Card className="roster monitor-runs">
        <Tabs value={tab} onValueChange={setTab}>
          <header>
            <TabsList variant="line" aria-label="Agent views">
              <TabsTrigger value="timeline">Run timeline</TabsTrigger>
              <TabsTrigger value="directory">
                Directory <span>{agents.length + subagents.length}</span>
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
            {onTimeline && (
              <>
                <ChoiceGroup
                  compact
                  label="Timeline duration"
                  options={choices}
                  value={minutes + 'm'}
                  onChange={choose}
                />
                <Select
                  className="small-duration"
                  label="Timeline duration"
                  layout="hiddenLabel"
                  value={minutes + 'm'}
                  onChange={(event) => choose(event.target.value)}
                >
                  {windows.map((w) => (
                    <option key={w} value={w + 'm'}>
                      {w} min
                    </option>
                  ))}
                </Select>
              </>
            )}
          </header>
          <TabsContent value="timeline">
            <LiveTimeline view={view} minutes={minutes} />
          </TabsContent>
          <TabsContent value="directory">
            <LiveDirectory view={view} query={query} clear={() => setQuery('')} />
          </TabsContent>
        </Tabs>
      </Card>
      {onTimeline && (
        <div className="agent-extras">
          <LiveFeed view={view} />
          <LiveNextModels view={view} canEdit={canEdit} />
        </div>
      )}
    </div>
  )
}
