import type { Snapshot } from '../contract'

const UNKNOWN_ACTOR = 'Actor unknown'

export type State = 'Running' | 'Blocked' | 'Done' | 'Queued'

export interface Item {
  key: string
  at: number
  label: string
  state: State
  task: string | null
  title: string
  // The agent group this row counts under.
  agent: string
  who: string
  // A failed check or a failed criterion.
  failed: boolean
  run?: string
}

function agentName(role: string) {
  if (role === 'pm' || role === 'main') return 'Project manager'
  if (role === 'qa' || role === 'qa-tester') return 'QA'
  return role.replace(/[-_]/g, ' ').replace(/^./, (c) => c.toUpperCase())
}

function eventRun(data: Snapshot, role: string, at: number) {
  // The snapshot omits the lane id on events. Only link an unambiguous role and time.
  const wanted = role === 'main' ? 'pm' : role
  const matches = [...data.lanes, ...data.past].filter((run) => {
    const end = 'ended' in run ? run.ended : run.updated
    return (run.role ?? 'worker') === wanted && run.started <= at && at <= end
  })
  return matches.length === 1 ? matches[0].id : undefined
}

export function mergeHistory(data: Snapshot): Item[] {
  const titles = new Map(data.tasks.map((task) => [task.id, task.title]))
  const events = data.events.map(
    (event, index): Item => ({
      key: 'event-' + index,
      at: event.at,
      label: event.label,
      state: event.state,
      task: event.task,
      title: (event.task && titles.get(event.task)) || '',
      agent: agentName(event.role),
      who: agentName(event.role),
      failed: event.label === 'Check failed',
      run: event.task ? undefined : eventRun(data, event.role, event.at),
    }),
  )
  const verdicts = data.verdicts.map((verdict, index): Item => {
    const actor = verdict.actor ? agentName(verdict.actor) : ''
    const passed = verdict.result === 'pass'
    return {
      key: 'verdict-' + index,
      at: verdict.at,
      label: 'Criterion ' + verdict.criterion + (passed ? ' passed' : ' failed'),
      state: passed ? 'Done' : 'Blocked',
      task: verdict.task,
      title: titles.get(verdict.task) ?? '',
      agent: actor || UNKNOWN_ACTOR,
      who: actor ? 'Decided by ' + actor : UNKNOWN_ACTOR,
      failed: !passed,
    }
  })
  return [...events, ...verdicts].sort((a, b) => b.at - a.at)
}

export function sameDay(a: number, b: number) {
  return new Date(a).toDateString() === new Date(b).toDateString()
}
