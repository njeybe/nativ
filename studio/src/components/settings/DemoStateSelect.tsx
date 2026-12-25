import { ChevronDown } from 'lucide-react'
import { Select } from '../ui/Select'

const modes = ['In progress', 'All done', 'Read-only', 'Offline'] as const
export type Mode = (typeof modes)[number]
export interface DemoControls {
  mode: Mode
  change: (mode: Mode) => void
  release: string
}

export function DemoStateSelect({ mode, change }: DemoControls) {
  return (
    <div className="demo-select">
      <Select
        label="Demo state"
        layout="inline"
        value={mode}
        onChange={(event) => change(event.target.value as Mode)}
      >
        {modes.map((name) => (
          <option key={name}>{name}</option>
        ))}
      </Select>
      <ChevronDown size={15} />
    </div>
  )
}
