import { Search } from 'lucide-react'
import { agents, assignment, specialties, type Role } from '../../data/models'
import type { Studio } from '../../studio'
import { Mark } from '../Mark'
import { Status } from '../Status'
import { Button } from '../ui/Button'
import { EmptyState } from '../ui/EmptyState'
import { ListRow } from '../ui/ListRow'

interface Props {
  studio: Studio
  query: string
  clear: () => void
}

export function AgentDirectory({ studio, query, clear }: Props) {
  const search = query.trim().toLowerCase()

  function roleInfo(role: Role) {
    const tasks = studio.tasks.filter((task) => task.role === role)
    const match = search
      ? tasks.find(({ id, title }) => `#${id} ${title}`.toLowerCase().includes(search))
      : undefined
    if (match) return { role, task: match, description: `#${match.id} · ${match.title}` }

    const run = tasks.find((task) => task.status === 'Running' || task.status === 'Blocked')
    const task = run ?? tasks.find((task) => task.status === 'Queued')
    const next = assignment(role, studio.choices)
    const description = run
      ? `${run.model} · #${run.id}`
      : 'Next · ' + next.model + (studio.choices[role] ? '' : ' · Inherited')
    const fields = [role, description, task?.status ?? 'Idle']
    if (fields.some((field) => field.toLowerCase().includes(search))) return { role, task, description }
  }

  const groups = [
    { label: 'Agents', members: agents.map(roleInfo).filter((member) => member !== undefined) },
    { label: 'Subagents', members: specialties.map(roleInfo).filter((member) => member !== undefined) },
  ].filter((group) => group.members.length)

  if (!groups.length) {
    return (
      <EmptyState icon={<Search size={22} />} title="No matching agents">
        <Button variant="link" onClick={clear}>
          Clear search
        </Button>
      </EmptyState>
    )
  }
  return (
    <div className="role-groups">
      {groups.map(({ label, members }) => (
        <section key={label}>
          <h2>
            {label} <span className="agent-count">{members.length}</span>
          </h2>
          {members.map(({ role, task, description }) => (
            <ListRow
              key={role}
              leading={<Mark role={role} />}
              trailing={task ? <Status state={task.status} /> : <small>Idle</small>}
              description={description}
              onClick={() => (task ? studio.open(task) : studio.edit(role))}
            >
              <b>{role}</b>
            </ListRow>
          ))}
        </section>
      ))}
    </div>
  )
}
