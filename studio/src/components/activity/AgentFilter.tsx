import { Check } from 'lucide-react'
import type { HistoryEntry } from '../../data/history'
import type { Role } from '../../data/models'
import { Mark } from '../Mark'
import { Button } from '../ui/Button'
import { Card } from '../ui/Card'

interface Props {
  entries: HistoryEntry[]
  agents: Role[]
  selected: string
  select: (agent: string) => void
}

export function AgentFilter({ entries, agents, selected, select }: Props) {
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
      {agents.map((role) => (
        <Button
          className="facet"
          key={role}
          aria-pressed={role === selected}
          onClick={() => select(role === selected ? '' : role)}
        >
          <Mark role={role} />
          {role}
          {role === selected && <Check size={16} />}
          <span>{entries.filter(({ task }) => task.role === role).length}</span>
        </Button>
      ))}
    </Card>
  )
}
