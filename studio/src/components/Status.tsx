import { Activity, CircleDashed, CircleCheck, OctagonAlert } from 'lucide-react'
import type { Status as State } from '../data/tasks'
export const icons = {
  Done: CircleCheck,
  Running: Activity,
  Blocked: OctagonAlert,
  Queued: CircleDashed,
}
export function Status({ state }: { state: State }) {
  const Icon = icons[state]
  return (
    <span className={'status ' + state}>
      <Icon size={16} />
      {state}
    </span>
  )
}
