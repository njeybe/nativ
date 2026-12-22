import { ProviderFilter } from '../../components/models/ProviderFilter'

export interface AssignedRow {
  provider: string
}

export function providerCounts(names: string[], rows: AssignedRow[]) {
  return [...new Set(names)].sort().map((name) => ({
    name,
    count: rows.filter((row) => row.provider === name).length,
  }))
}

interface Props {
  counts: { name: string; count: number }[]
  selected: string
  select: (name: string) => void
}

// Counts are assigned roles. They say nothing about whether a provider is connected.
export function ProviderCounts({ counts, selected, select }: Props) {
  return <ProviderFilter providers={counts} selected={selected} select={select} />
}
