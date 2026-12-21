import { ArrowRight } from 'lucide-react'
import { assignment, specialties } from '../../data/models'
import type { Studio } from '../../studio'
import { Mark } from '../Mark'
import { Card } from '../ui/Card'
import { EffortLevel } from './EffortLevel'

export function WorkerDefault({ studio }: { studio: Studio }) {
  const worker = assignment('Worker', studio.choices)
  const inherited = specialties.filter((role) => !studio.choices[role])
  return (
    <Card className="default-model" onClick={() => studio.edit('Worker')}>
      <span className="default-title">
        <Mark role="Worker" />
        Worker default
      </span>
      <span className="default-choice">
        <b>{worker.model}</b>
        <EffortLevel effort={worker.effort} />
      </span>
      <span className="inheritance-count">
        {inherited.length} of {specialties.length} subagents use this default
      </span>
      <span className="link">
        {studio.locked ? 'View' : 'Edit'} default <ArrowRight size={16} />
      </span>
    </Card>
  )
}
