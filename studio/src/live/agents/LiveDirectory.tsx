import { useState } from 'react'
import { Search } from 'lucide-react'
import { Button } from '../../components/ui/Button'
import { Card } from '../../components/ui/Card'
import { EmptyState } from '../../components/ui/EmptyState'
import { ListRow } from '../../components/ui/ListRow'
import { MessageAgent, type Member } from './MessageAgent'
import { tone } from '../tasks/TaskBoard'
import { inheritedRoles, label } from '../summary'
import type { Snapshot, Work } from '../contract'
import type { View } from '../view'

interface Props {
  view: View
  query: string
  clear: () => void
}

// Plain job names and descriptions for the known roles; any other role keeps its label.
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

const order: Record<string, number> = { Working: 0, Checking: 0, Paused: 0, Waiting: 0, Finished: 1 }

export function directoryRoles(data: Snapshot) {
  return {
    agents: data.roles.map((r) => r.role),
    subagents: inheritedRoles(data),
  }
}

function currentWork(data: Snapshot, role: string) {
  const tasks = data.tasks.filter((task) => task.role === role)
  const running = tasks.find((task) => task.status === 'Running' || task.status === 'Blocked')
  return running ?? tasks.find((task) => task.status === 'Queued')
}

// A job with recorded work shows its last state: its live run, its waiting or paused task, or its finished runs.
function statusWord(data: Snapshot, role: string) {
  const lane = data.lanes.find((l) => l.role === role)
  if (lane) return { text: lane.state, lane }
  const work = currentWork(data, role)
  if (work?.status === 'Blocked') return { text: 'Paused', lane: undefined }
  if (work?.status === 'Queued') return { text: 'Waiting', lane: undefined }
  if (work?.status === 'Running') return { text: 'Working', lane: undefined }
  const ran = data.past.some((run) => run.role === role)
  const delivered = data.tasks.some((t) => t.role === role && t.status === 'Done')
  return { text: ran || delivered ? 'Finished' : 'Not started', lane: undefined }
}

// The line under a job says what it is doing now, or what it last finished.
function workLine(task: Work | undefined) {
  if (!task) return 'No work recorded yet.'
  return task.outcomeTitle ?? 'No plain description yet'
}

function memberFor(data: Snapshot, role: string, search: string): Member | undefined {
  const work = currentWork(data, role)
  const { text, lane } = statusWord(data, role)
  const job = jobs[role] ?? { name: label(role), purpose: 'Job not reported' }
  const line = workLine(work)
  const haystack = [job.name, line, text].join(' ').toLowerCase()
  if (search && !haystack.includes(search)) return undefined
  return { role, name: job.name, purpose: job.purpose, line, status: text, lane }
}

export function LiveDirectory({ view, query, clear }: Props) {
  const { data } = view
  const [chosen, setChosen] = useState<Member>()
  const search = query.trim().toLowerCase()
  const { agents, subagents } = directoryRoles(data)
  const members = [...agents, ...subagents]
    .map((role) => memberFor(data, role, search))
    .filter((m): m is Member => m !== undefined)
    .sort((a, b) => (order[a.status] ?? 2) - (order[b.status] ?? 2))

  return (
    <Card className="agents-panel">
      <p className="agents-kicker">Agents are AI assistants</p>
      <h2>Who’s working on {data.project}?</h2>
      {members.length ? (
        <ul className="agent-list">
          {members.map((member) => (
            <li key={member.role}>
              <ListRow
                trailing={
                  <span className="agent-state" data-tone={tone(member.status)}>
                    {member.status}
                  </span>
                }
                description={member.line}
                onClick={() => setChosen(member)}
              >
                <b>{member.name}</b>
              </ListRow>
            </li>
          ))}
        </ul>
      ) : (
        <EmptyState icon={<Search size={22} />} title="No matching agents">
          <p>Try another search.</p>
          <Button variant="link" onClick={clear}>
            Clear search
          </Button>
        </EmptyState>
      )}
      {chosen && <MessageAgent view={view} member={chosen} onClose={() => setChosen(undefined)} />}
    </Card>
  )
}
