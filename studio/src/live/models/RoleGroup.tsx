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

// Plain job names and purposes, the same words the Agents page uses.
const jobs: Record<string, { name: string; purpose: string }> = {
  architect: { name: 'Architect', purpose: 'Designs the contracts the work must follow.' },
  pm: { name: 'Project manager', purpose: 'Plans the order of work and checks progress.' },
  main: { name: 'Project manager', purpose: 'Plans the order of work and checks progress.' },
  worker: { name: 'Builder', purpose: 'Makes the changes for one task.' },
  frontend: { name: 'Designer', purpose: 'Builds the screens and what people see.' },
  backend: { name: 'Developer', purpose: 'Builds the data and server work.' },
  verifier: { name: 'Checker', purpose: 'Checks finished work against its criteria.' },
  qa: { name: 'Tester', purpose: 'Tries the work as a customer would.' },
  'qa-tester': { name: 'Tester', purpose: 'Tries the work as a customer would.' },
  explorer: { name: 'Explorer', purpose: 'Reports what already exists in the project.' },
  researcher: { name: 'Researcher', purpose: 'Looks up information and reports what it finds.' },
  documenter: { name: 'Writer', purpose: 'Updates the written guides after a milestone passes.' },
}

const unwritten = 'The team has not written this in plain words yet.'

export function jobOf(role: string) {
  return jobs[role] ?? { name: label(role), purpose: unwritten }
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
            leading={<RoleMark role={role} />}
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
