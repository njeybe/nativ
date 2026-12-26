import { ListRow } from '../../components/ui/ListRow'
import { jobOf } from '../role-names'
import type { Assignment } from '../contract'

export interface RoleRow {
  role: string
  model: string | null
  provider: string
  effort: Assignment['effort']
  inherited: boolean
}

interface Props {
  rows: RoleRow[]
  open: (role: string) => void
}

// A job that inherits the Builder default opens that default, so one choice changes all of them.
export function RoleGroup({ rows, open }: Props) {
  return (
    <div className="job-rows">
      {rows.map(({ role, model, inherited }) => {
        const job = jobOf(role)
        return (
          <ListRow
            key={role}
            className="job-row"
            trailing={<span className="job-model">{model ?? 'Provider default'}</span>}
            description={job.purpose}
            onClick={() => open(inherited ? 'worker' : role)}
          >
            <b>{job.name}</b>
          </ListRow>
        )
      })}
    </div>
  )
}
