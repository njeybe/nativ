import { ArrowRight } from 'lucide-react'
import { Button } from '../../components/ui/Button'
import { ListRow } from '../../components/ui/ListRow'
import { RoleMark } from '../RoleMark'
import { label } from '../summary'
import type { Assignment } from '../contract'

export interface RoleRow {
  role: string
  model: string | null
  provider: string
  effort: Assignment['effort']
  inherited: boolean
}

const levels = ['low', 'medium', 'high', 'max']

export function EffortBars({ effort }: { effort: Assignment['effort'] }) {
  if (!effort) return <span className="effort-level">Not reported</span>
  const level = levels.indexOf(effort)
  return (
    <span className="effort-level">
      <span aria-hidden="true">
        {levels.map((item, index) => (
          <i key={item} data-filled={index <= level} />
        ))}
      </span>
      {label(effort)}
    </span>
  )
}

interface Props {
  title: string
  rows: RoleRow[]
  canEdit: boolean
  open: (role: string) => void
  inherited?: boolean
}

export function RoleGroup({ title, rows, canEdit, open, inherited }: Props) {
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
          <Button variant="link" onClick={() => open('worker')}>
            {canEdit ? 'Edit' : 'View'} default <ArrowRight size={14} />
          </Button>
        )}
      </div>
      {rows.map(({ role, provider, model, effort, inherited: fromWorker }) => (
        <ListRow
          key={role}
          className="assignment-row"
          leading={<RoleMark role={role} />}
          trailing={
            <>
              <span className="assignment-model">
                {model ?? 'Provider default'}
                <small>{provider}</small>
              </span>
              <EffortBars effort={effort} />
            </>
          }
          onClick={() => open(fromWorker ? 'worker' : role)}
        >
          <b>{label(role)}</b>
        </ListRow>
      ))}
    </section>
  )
}
