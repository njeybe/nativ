import type { Assignments, Role } from './data/models'
import type { Task, Filter, RunEvent } from './data/tasks'
import type { Page } from './pages'

export { pages, type Page } from './pages'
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
