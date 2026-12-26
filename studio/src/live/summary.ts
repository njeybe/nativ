import { inbox } from './request-list.ts'
import type { Snapshot, Assignment, Work } from './contract.ts'

export function changes(previous: Snapshot | undefined, current: Snapshot) {
  if (!previous || previous === current || previous.project !== current.project)
    return 'First check-in in this browser'
  const states = new Map(previous.tasks.map((task) => [task.id, task.status]))
  const changed = current.tasks.filter((task) => states.get(task.id) !== task.status)
  const count = (status: Work['status']) => changed.filter((task) => task.status === status).length
  const before = new Set(inbox(previous).pending.map((item) => item.id))
  const now = new Set(inbox(current).pending.map((item) => item.id))
  const newRequests = [...now].filter((id) => !before.has(id)).length
  const resolved = [...before].filter((id) => !now.has(id)).length
  const assignments = current.roles.filter((role) => {
    const old = previous.roles.find((r) => r.role === role.role)
    return (
      old && (old.provider !== role.provider || old.model !== role.model || old.effort !== role.effort)
    )
  }).length
  const updates = [
    count('Done') && count('Done') + ' completed',
    count('Running') && count('Running') + ' started',
    count('Blocked') && count('Blocked') + ' blocked',
    count('Queued') && count('Queued') + ' queued',
    count('Dropped') && count('Dropped') + ' dropped',
    newRequests && newRequests + ' new ' + (newRequests === 1 ? 'request' : 'requests'),
    resolved && resolved + ' closed',
    assignments && assignments + ' model ' + (assignments === 1 ? 'change' : 'changes'),
  ].filter(Boolean)
  if (updates.length) return updates.join(' · ')
  const events = current.events.filter((e) => e.at > previous.at)
  return events.length
    ? events.length + ' new ' + (events.length === 1 ? 'event' : 'events')
    : 'No new changes'
}

export function label(role: string) {
  if (role === 'pm' || role === 'main') return 'Project manager'
  if (role === 'qa' || role === 'qa-tester') return 'QA'
  return role.replace(/[-_]/g, ' ').replace(/^./, (c) => c.toUpperCase())
}
export function settingFor(role: string, roles: Assignment[]) {
  return roles.find((a) => a.role === role) ?? roles.find((a) => a.role === 'worker')
}
export function describe(setting: Assignment) {
  return [
    setting.model ?? 'Provider default',
    setting.provider,
    setting.effort && setting.effort + ' effort',
  ]
    .filter(Boolean)
    .join(' · ')
}
export function time(at: number) {
  return new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
}
export function stamp(at: number) {
  return new Date(at).toLocaleString([], {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })
}

export function taskRole(task: Work) {
  return task.role === 'documenter' ? 'documenter' : 'worker'
}
export function inheritedRoles(data: Snapshot) {
  const roles = [...data.tasks.map((t) => t.role), ...data.lanes.map((l) => l.role)]
  return [...new Set(roles.filter((role) => !data.roles.some((r) => r.role === role)))].sort()
}
