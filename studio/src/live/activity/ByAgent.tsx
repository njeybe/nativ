import { Check, CircleHelp } from 'lucide-react'
import { Button } from '../../components/ui/Button'
import { Card } from '../../components/ui/Card'
import { RoleMark } from '../RoleMark'
import { countByAgent, UNKNOWN_ACTOR, type Item } from './history'

interface Props {
  items: Item[]
  agents: string[]
  selected: string
  select: (agent: string) => void
}

export function ByAgent({ items, agents, selected, select }: Props) {
  return (
    <Card className="agent-filter">
      <header>
        <h2>By agent</h2>
        {selected ? (
          <Button variant="link" onClick={() => select('')}>
            Clear
          </Button>
        ) : (
          <small>Events</small>
        )}
      </header>
      {agents.map((agent) => (
        <Button
          className="facet"
          key={agent}
          aria-pressed={agent === selected}
          onClick={() => select(agent === selected ? '' : agent)}
        >
          {agent === UNKNOWN_ACTOR ? <CircleHelp size={19} /> : <RoleMark role={agent} />}
          {agent}
          {agent === selected && <Check size={16} />}
          <span>{countByAgent(items, agent)}</span>
        </Button>
      ))}
    </Card>
  )
}
