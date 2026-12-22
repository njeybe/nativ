import { useState } from 'react'
import { Activity, ArrowUpRight, Clock3, OctagonAlert } from 'lucide-react'
import { Button } from '../components/ui/Button'
import { Card } from '../components/ui/Card'
import { ChoiceGroup } from '../components/ui/ChoiceGroup'
import { Select } from '../components/ui/Select'
import { Tabs, TabsList, TabsTrigger, TabsContent } from '../components/ui/shadcn/Tabs'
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

export function Runs({ view }: { view: View }) {
  const [minutes, setMinutes] = useState<Window>(15)
  const choose = (value: string) => setMinutes(parseInt(value) as Window)
  return (
    <div className="dashboard agent-board">
      <Summary view={view} />
      <Card className="roster monitor-runs">
        <Tabs value="timeline">
          <header>
            <TabsList variant="line" aria-label="Agent views">
              <TabsTrigger value="timeline">Run timeline</TabsTrigger>
            </TabsList>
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
          </header>
          <TabsContent value="timeline">
            <LiveTimeline view={view} minutes={minutes} />
          </TabsContent>
        </Tabs>
      </Card>
      <div className="agent-extras">
        <LiveFeed view={view} />
      </div>
    </div>
  )
}
