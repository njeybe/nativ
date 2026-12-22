import { useState } from 'react'
import { Card } from '../components/ui/Card'
import { ChoiceGroup } from '../components/ui/ChoiceGroup'
import { Select } from '../components/ui/Select'
import { LiveTimeline } from './agents/LiveTimeline'
import { windows, type Window } from './agents/runSpans'
import { LiveFeed } from './overview/LiveFeed'
import type { View } from './view'

const choices = windows.map((w) => w + 'm')

export function Runs({ view }: { view: View }) {
  const [minutes, setMinutes] = useState<Window>(15)
  const { data, offline } = view
  const active = data.lanes.filter((l) => l.state === 'Working' || l.state === 'Checking').length
  const choose = (value: string) => setMinutes(parseInt(value) as Window)
  return (
    <div className="dashboard agent-board">
      <Card className="roster monitor-runs">
        <header>
          <h2>{offline ? 'Last known runs' : 'Agent runs'}</h2>
          <small>{active} active</small>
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
        <LiveTimeline view={view} minutes={minutes} />
      </Card>
      <div className="agent-extras">
        <LiveFeed view={view} />
      </div>
    </div>
  )
}
