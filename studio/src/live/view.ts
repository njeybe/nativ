import { pages, type Page } from '../pages'
import { states } from '../statuses'
import type { Snapshot, Work } from './contract'

const destinations = [...pages, 'Settings'] as const
const tabs = ['overview', 'transcript', 'changes', 'checks', 'evidence', 'decisions'] as const
const taskTabs = ['board', 'flow', 'worktrees'] as const
const filters = ['All', ...states, 'Dropped'] as const

export type InspectorTab = (typeof tabs)[number]
export type TasksTab = (typeof taskTabs)[number]
export type Panel =
  | { kind: 'task' | 'lane'; id: string; tab?: InspectorTab }
  | { kind: 'model'; role: string }
// Needs you is a page of its own, not a side panel: a request or the low-risk list opens it.
export type Destination = Panel | { kind: 'requests' }
export type Filter = 'All' | Work['status']
export interface View {
  data: Snapshot
  offline: boolean
  open: (destination: Destination) => void
  // milestone: undefined opens the active one, '' opens all milestones
  navigate: (page: Page, filter?: Filter, milestone?: string) => void
}

export interface Requests {
  decision?: string
  lowRisk?: boolean
}

export interface Route {
  page: (typeof destinations)[number]
  tasksTab: TasksTab
  filter: Filter
  milestone?: string
  requests?: Requests
  stack: Panel[]
}

export function readRoute(): Route {
  const params = new URLSearchParams(location.hash.slice(1))
  const stack: Panel[] = []
  // Keep nested links in order so Escape still returns to the parent after a reload.
  for (const [key, value] of params) {
    if (!value) continue
    if (key === 'model') stack.push({ kind: 'model', role: value })
    if (key === 'task') stack.push({ kind: 'task', id: value })
    if (key === 'run') stack.push({ kind: 'lane', id: value })
    if (key === 'tab') {
      const panel = stack.at(-1)
      if (panel?.kind === 'task' || panel?.kind === 'lane') {
        panel.tab = tabs.find((tab) => tab === value)
      }
    }
  }
  return {
    page: destinations.find((page) => page === params.get('page')) ?? 'Overview',
    tasksTab: taskTabs.find((tab) => tab === params.get('tasks')) ?? 'board',
    filter: filters.find((filter) => filter === params.get('filter')) ?? 'All',
    milestone: params.get('milestone') ?? undefined,
    requests: params.has('requests')
      ? { decision: params.get('decision') || undefined, lowRisk: params.get('review') === 'low' }
      : undefined,
    stack,
  }
}

export function routeHash({ page, tasksTab, filter, milestone, requests, stack }: Route) {
  const params = new URLSearchParams({ page })
  if (page === 'Tasks') {
    params.set('tasks', tasksTab)
    params.set('filter', filter)
    if (milestone !== undefined) params.set('milestone', milestone)
  }
  if (requests) {
    params.set('requests', '1')
    if (requests.decision) params.set('decision', requests.decision)
    if (requests.lowRisk) params.set('review', 'low')
  }
  for (const panel of stack) {
    if (panel.kind === 'model') params.append('model', panel.role)
    else {
      params.append(panel.kind === 'task' ? 'task' : 'run', panel.id)
      if (panel.tab) params.append('tab', panel.tab)
    }
  }
  return '#' + params
}
