import type { Assignments, Role } from './data/models'
import type { Task, Filter, RunEvent } from './data/tasks'

export const pages = ['Overview', 'Agents', 'Tasks', 'Activity', 'Models'] as const
export type Page = (typeof pages)[number]
export type Studio = {
  tasks: Task[]
  events: RunEvent[]
  choices: Assignments
  complete: boolean
  offline: boolean
  locked: boolean
  open: (task: Task) => void
  edit: (role: Role) => void
  navigate: (page: Page, filter?: Filter) => void
}
