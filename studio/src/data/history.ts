import { effectiveModel, snapshotMinute, time, type RunEvent, type Task } from './tasks.ts'
import type { Assignments, Model } from './models.ts'

export interface HistoryEntry {
  minute: number
  label: string
  state: RunEvent[3]
  task: Task
  model: Model
}

export function historyEntries(events: RunEvent[], tasks: Task[], choices: Assignments) {
  const byId = new Map(tasks.map((task) => [task.id, task]))
  return events.map(([minute, id, label, state]): HistoryEntry => {
    const task = byId.get(id)
    if (!task) throw new Error('Missing task #' + id + ' in demo history')
    return { minute, label, state, task, model: effectiveModel(task, choices) }
  })
}

export function matchesEvent({ minute, label, task, model }: HistoryEntry, query: string) {
  return [time(minute), label, '#' + task.id, task.title, task.role, model]
    .join(' ')
    .toLowerCase()
    .includes(query.trim().toLowerCase())
}

export function historyBuckets(entries: HistoryEntry[]) {
  // Six five-minute intervals, ending with the minute of the current snapshot.
  return Array.from({ length: 6 }, (_, index) => {
    const end = snapshotMinute - (5 - index) * 5
    const start = end - 4
    const events = entries.filter(({ minute }) => minute >= start && minute <= end)
    return { start, end, events, label: time(start) + '–' + time(end) }
  })
}
export type HistoryBucket = ReturnType<typeof historyBuckets>[number]
