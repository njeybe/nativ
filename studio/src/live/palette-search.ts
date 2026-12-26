import {
  Activity,
  Database,
  Gauge,
  GitBranch,
  KeyRound,
  LayoutGrid,
  ListChecks,
  Plus,
  RefreshCw,
  Search,
  Settings,
  ShieldCheck,
  SlidersHorizontal,
  Terminal,
  Timer,
  Users,
  type LucideIcon,
} from 'lucide-react'
import { pages, type Page } from '../pages'
import type { Snapshot } from './contract'
import { UNWRITTEN_TEXT } from './activity/Updates'
import type { TechnicalTool } from './view'

export interface FindItem {
  id: string
  group: string
  label: string
  detail?: string
  // Extra words that find the item, such as its technical title or task number.
  words?: string
  icon: LucideIcon
  disabled?: boolean
  run: () => void
}

export interface FindActions {
  go: (page: Page) => void
  settings: () => void
  needsYou: () => void
  decision: (id: string) => void
  task: (id: string) => void
  technical: (tool: TechnicalTool) => void
  reports: () => void
  searchTasks: () => void
  refresh: () => void
}

const pageIcons: Record<Page, LucideIcon> = {
  Overview: LayoutGrid,
  Agents: Users,
  Tasks: ListChecks,
  Activity: Activity,
  Models: SlidersHorizontal,
}

// Only these names are searchable; each tool keeps its own row under Settings → Technical.
const technicalNames: Record<TechnicalTool, { title: string; icon: LucideIcon }> = {
  worktrees: { title: 'Worktrees', icon: GitBranch },
  risk: { title: 'Code changes and file risk', icon: ShieldCheck },
  usage: { title: 'Usage', icon: Gauge },
  benchmarks: { title: 'Benchmarks', icon: Timer },
  runs: { title: 'Transcripts and raw logs', icon: Terminal },
  timeline: { title: 'Agent run timeline', icon: Activity },
  providers: { title: 'Providers and keys', icon: KeyRound },
  triage: { title: 'Triage', icon: ShieldCheck },
  limits: { title: 'Project limits', icon: SlidersHorizontal },
  previous: { title: 'Database and previous Studio', icon: Database },
  add: { title: 'Add task', icon: Plus },
}

const resultLimit = 30

function taskItem(task: Snapshot['tasks'][number], run: () => void): FindItem {
  const number = task.id.match(/\d+/)?.[0]
  const numberText = number ? ` #${number}` : ''
  return {
    id: 'task-' + task.id,
    group: 'Tasks',
    label: task.outcomeTitle ? task.outcomeTitle + numberText : 'Task' + numberText,
    detail: task.outcomeTitle ? undefined : UNWRITTEN_TEXT,
    words: [task.title, numberText].join(' '),
    icon: ListChecks,
    run,
  }
}

export function findItems(data: Snapshot, offline: boolean, actions: FindActions): FindItem[] {
  const pageItems: FindItem[] = pages.map((page) => ({
    id: 'page-' + page,
    group: 'Go to',
    label: page,
    icon: pageIcons[page],
    run: () => actions.go(page),
  }))
  const navigation: FindItem[] = [
    ...pageItems,
    { id: 'settings', group: 'Go to', label: 'Settings', icon: Settings, run: actions.settings },
    { id: 'needs-you', group: 'Go to', label: 'Needs you', icon: ListChecks, run: actions.needsYou },
    {
      id: 'reports',
      group: 'Go to',
      label: 'Reports',
      detail: 'Activity',
      icon: Activity,
      run: actions.reports,
    },
  ]
  const decisions: FindItem[] = data.requests.map((request) => ({
    id: 'decision-' + request.id,
    group: 'Needs you',
    label: request.explanation?.question ?? request.title,
    icon: ListChecks,
    run: () => actions.decision(request.id),
  }))
  const tasks = data.tasks.map((task) => taskItem(task, () => actions.task(task.id)))
  const tools: FindItem[] = (Object.keys(technicalNames) as TechnicalTool[]).map((tool) => ({
    id: 'tool-' + tool,
    group: 'Technical tools',
    label: technicalNames[tool].title,
    detail: 'Settings → Technical',
    icon: technicalNames[tool].icon,
    run: () => actions.technical(tool),
  }))
  const actionItems: FindItem[] = [
    {
      id: 'search-tasks',
      group: 'Actions',
      label: 'Search tasks',
      icon: Search,
      run: actions.searchTasks,
    },
    {
      id: 'refresh',
      group: 'Actions',
      label: 'Refresh project',
      icon: RefreshCw,
      disabled: offline,
      run: actions.refresh,
    },
  ]
  return [...navigation, ...decisions, ...tasks, ...tools, ...actionItems]
}

// Every typed word must appear in the label or its extra words, in any order.
export function matchItems(items: FindItem[], query: string): FindItem[] {
  const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean)
  const matches = items.filter((item) => {
    const text = [item.label, item.words ?? ''].join(' ').toLowerCase()
    return terms.every((term) => text.includes(term))
  })
  return matches.slice(0, resultLimit)
}
