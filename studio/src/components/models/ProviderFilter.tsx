import { Check } from 'lucide-react'
import { Card } from '../ui/Card'
import { Button } from '../ui/Button'

interface Props {
  providers: { name: string; count: number }[]
  selected: string
  select: (name: string) => void
}

export function ProviderFilter({ providers, selected, select }: Props) {
  const total = providers.reduce((sum, provider) => sum + provider.count, 0)
  return (
    <Card className="provider-filter">
      <header>
        <h2>By provider</h2>
        {selected ? (
          <Button variant="link" onClick={() => select('')}>
            Clear
          </Button>
        ) : (
          <small>Roles</small>
        )}
      </header>
      {providers.map(({ name, count }) => (
        <Button
          className="provider-choice"
          key={name}
          aria-pressed={selected === name}
          disabled={!count}
          onClick={() => select(selected === name ? '' : name)}
        >
          <span>
            {name}
            {selected === name && <Check size={15} />}
          </span>
          <span>{count}</span>
          <span className="provider-track" aria-hidden>
            <i style={{ width: total ? (100 * count) / total + '%' : '0%' }} />
          </span>
        </Button>
      ))}
    </Card>
  )
}
