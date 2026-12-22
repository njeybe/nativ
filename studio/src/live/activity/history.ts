import type { Snapshot } from '../contract'

export const INTERVAL = 5 * 60000
export const INTERVALS = 6
export const UNKNOWN_ACTOR = 'Actor unknown'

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

export interface Bucket {
  start: number
  end: number
  items: Item[]
}

export interface Filters {
  query: string
  agent: string
}

// One rule for chart, legend and feed: only a failed item is coral; a stopped run is work.
export function tone(item: Item): State {
  if (item.failed) return 'Blocked'
  return item.state === 'Blocked' ? 'Running' : item.state
}

export function agentName(role: string) {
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

function matchesQuery(item: Item, query: string) {
  const needle = query.trim().toLowerCase()
  const text = [item.label, item.task, item.title, item.agent, item.who].join(' ')
  return text.toLowerCase().includes(needle)
}

// Search and agent narrow every view; the interval and the tab apply after.
export function narrow(items: Item[], { query, agent }: Filters) {
  return items.filter((item) => matchesQuery(item, query) && (!agent || item.agent === agent))
}

// Six intervals of five minutes, the last one ending at the snapshot time.
export function buckets(items: Item[], at: number): Bucket[] {
  return Array.from({ length: INTERVALS }, (_, index) => {
    const end = at - (INTERVALS - 1 - index) * INTERVAL
    const start = end - INTERVAL
    return { start, end, items: items.filter((item) => item.at > start && item.at <= end) }
  })
}

export function inBucket(item: Item, bucket?: Bucket) {
  return !bucket || (item.at > bucket.start && item.at <= bucket.end)
}

export function agentNames(items: Item[]) {
  return [...new Set(items.map((item) => item.agent))].sort((a, b) => a.localeCompare(b))
}

export function countByAgent(items: Item[], agent: string) {
  return items.filter((item) => item.agent === agent).length
}

export function sameDay(a: number, b: number) {
  return new Date(a).toDateString() === new Date(b).toDateString()
}
