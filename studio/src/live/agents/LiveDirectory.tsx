import { Search } from 'lucide-react'
import { Status } from '../../components/Status'
import { Button } from '../../components/ui/Button'
import { EmptyState } from '../../components/ui/EmptyState'
import { ListRow } from '../../components/ui/ListRow'
import { RoleMark } from '../RoleMark'
import { inheritedRoles, label, settingFor } from '../summary'
import type { Snapshot } from '../contract'
import type { View } from '../view'

interface Props {
  view: View
  query: string
  clear: () => void
}

const active = ['Working', 'Checking', 'Paused', 'Waiting']

export function directoryRoles(data: Snapshot) {
  return {
    agents: data.roles.map((r) => r.role),
    subagents: inheritedRoles(data),
  }
}

function roleInfo(data: Snapshot, role: string, search: string, inherited: boolean) {
  const tasks = data.tasks.filter((task) => task.role === role)
  const needle = search.replace(/^#/, '')
  const found = needle
    ? tasks.find(({ id, title }) => `${id} ${title}`.toLowerCase().includes(needle))
    : undefined
  const lane = data.lanes.find((l) => l.role === role && active.includes(l.state))
  const run = tasks.find((task) => task.status === 'Running' || task.status === 'Blocked')
  const shown = found ?? run ?? tasks.find((task) => task.status === 'Queued')
  const setting = settingFor(role, data.roles)
  const model = setting?.model ?? 'Provider default'
  const working = run ?? (lane ? { status: 'Running' as const } : undefined)
  const description = found
    ? `#${found.id} · ${found.title}`
    : lane
      ? `${lane.model ?? 'Model not reported'}${lane.task ? ' · #' + lane.task : ''}`
      : 'Next · ' + model + (inherited ? ' · Inherited' : '')
  const status = found?.status ?? working?.status ?? shown?.status
  const fields = [label(role), description, status ?? 'Idle', model]
  if (search && !found && !fields.some((f) => f.toLowerCase().includes(needle))) return undefined
  return { role, description, status, task: shown, lane, inherited }
}

export function LiveDirectory({ view, query, clear }: Props) {
  const { data, open } = view
  const search = query.trim().toLowerCase()
  const { agents, subagents } = directoryRoles(data)
  const members = (roles: string[], inherited: boolean) =>
    roles.map((role) => roleInfo(data, role, search, inherited)).filter((m) => m !== undefined)
  const groups = [
    { name: 'Agents', members: members(agents, false) },
    { name: 'Subagents', members: members(subagents, true) },
  ].filter((group) => group.members.length)

  if (!groups.length) {
    return (
      <EmptyState icon={<Search size={22} />} title="No matching agents">
        <p>Try another search.</p>
        <Button variant="link" onClick={clear}>
          Clear search
        </Button>
      </EmptyState>
    )
  }

  function choose(member: NonNullable<ReturnType<typeof roleInfo>>) {
    if (member.task) return open({ kind: 'task', id: member.task.id })
    if (member.lane) return open({ kind: 'lane', id: member.lane.id })
    open({ kind: 'model', role: member.inherited ? 'worker' : member.role })
  }

  return (
    <div className="role-groups">
      {groups.map(({ name, members }) => (
        <section key={name}>
          <h2>
            {name} <span className="agent-count">{members.length}</span>
          </h2>
          {members.map((member) => (
            <ListRow
              key={member.role}
              leading={<RoleMark role={member.role} />}
              trailing={
                member.status && member.status !== 'Dropped' ? (
                  <Status state={member.status} />
                ) : (
                  <small>{member.status ?? 'Idle'}</small>
                )
              }
              description={member.description}
              onClick={() => choose(member)}
            >
              <b>{label(member.role)}</b>
            </ListRow>
          ))}
        </section>
      ))}
    </div>
  )
}
