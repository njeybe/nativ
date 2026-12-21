import { ArrowRight } from 'lucide-react'
import type { Studio } from '../../studio'
import type { Choice, Role } from '../../data/models'
import { Mark } from '../Mark'
import { Button } from '../ui/Button'
import { ListRow } from '../ui/ListRow'
import { EffortLevel } from './EffortLevel'

export interface AssignmentRow extends Choice {
  role: Role
  provider: string
}

interface Props {
  studio: Studio
  rows: AssignmentRow[]
  title: string
  inherited?: boolean
}

export function AssignmentGroup({ studio, rows, title, inherited }: Props) {
  return (
    <section className="assignment-group" aria-label={title}>
      <div className="assignment-heading">
        <h3>
          {title}
          <span>{rows.length}</span>
        </h3>
        <span>Model</span>
        <span>Effort</span>
        {inherited && (
          <Button variant="link" onClick={() => studio.edit('Worker')}>
            {studio.locked ? 'View' : 'Edit'} default <ArrowRight size={14} />
          </Button>
        )}
      </div>
      {rows.map(({ role, provider, model, effort }) => (
        <ListRow
          key={role}
          id={'assignment-' + encodeURIComponent(role)}
          className="assignment-row"
          leading={<Mark role={role} />}
          trailing={
            <>
              <span className="assignment-model">
                {model}
                <small>{provider}</small>
              </span>
              <EffortLevel effort={effort} />
            </>
          }
          onClick={() => studio.edit(role)}
        >
          <b>{role}</b>
        </ListRow>
      ))}
    </section>
  )
}
