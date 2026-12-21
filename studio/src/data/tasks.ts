import { assignment, type Role, type Assignments, type Model } from './models.ts'

export const states = ['Done', 'Running', 'Queued', 'Blocked'] as const
export type Status = (typeof states)[number]
export type Filter = Status | 'All'
export type Task = { id: number; title: string; role: Role; note: string } & (
  | { status: 'Queued'; model?: never; waitsFor?: number | 'release-checks' }
  | { status: Exclude<Status, 'Queued'>; model: Model }
)
export const release = '3.6.1'
// The demo replays a fixed snapshot in the 09:00 hour.
export const snapshotMinute = 42
export const lastVisitMinute = 25

export const sampleTasks: Task[] = [
  {
    id: 88,
    title: 'Show escalation notes',
    role: 'Frontend',
    status: 'Running',
    note: 'Keep the original task notes visible after escalation.',
    model: 'Sonnet 4.5',
  },
  {
    id: 87,
    title: 'Validate worktree IDs',
    role: 'Backend',
    status: 'Running',
    note: 'Reject empty or unknown IDs before a worktree is created.',
    model: 'GPT-5.2',
  },
  {
    id: 89,
    title: 'Stabilize worker tests',
    role: 'QA',
    status: 'Blocked',
    note: 'Three checks timed out under full load. Review the failed test on the host before retrying.',
    model: 'Gemini Flash',
  },
  {
    id: 90,
    title: 'Add dev link CLI',
    role: 'Backend',
    status: 'Queued',
    waitsFor: 87,
    note: 'Waiting for Backend to finish #87.',
  },
  {
    id: 91,
    title: 'Audit task permissions',
    role: 'Security',
    status: 'Queued',
    waitsFor: 87,
    note: 'Waiting for #87 to pass its checks.',
  },
  {
    id: 92,
    title: 'Write release notes',
    role: 'Documenter',
    status: 'Queued',
    waitsFor: 'release-checks',
    note: 'Waiting for all release checks to pass.',
  },
  {
    id: 86,
    title: 'Create the first task',
    role: 'Backend',
    status: 'Done',
    note: 'Verified task creation on an empty plan.',
    model: 'GPT-5.2',
  },
  {
    id: 85,
    title: 'Group task history',
    role: 'Frontend',
    status: 'Done',
    note: 'Grouped finished runs by milestone.',
    model: 'Sonnet 4.5',
  },
  {
    id: 84,
    title: 'Test queue recovery',
    role: 'QA',
    status: 'Done',
    note: 'Verified recovery after a worker disconnected.',
    model: 'Gemini Flash',
  },
  {
    id: 83,
    title: 'Improve role labels',
    role: 'Frontend',
    status: 'Done',
    note: 'Updated the agent role labels in Studio.',
    model: 'Sonnet 4.5',
  },
  {
    id: 82,
    title: 'Check setup paths',
    role: 'DevOps',
    status: 'Done',
    note: 'Verified setup uses the selected project directory.',
    model: 'GPT-5.2',
  },
  {
    id: 81,
    title: 'Refresh model list',
    role: 'Backend',
    status: 'Done',
    note: 'Refreshed the list of connected providers.',
    model: 'GPT-5.2',
  },
  {
    id: 80,
    title: 'Verify archived plans',
    role: 'QA',
    status: 'Done',
    note: 'Passed tests for completed milestones.',
    model: 'Gemini Flash',
  },
  {
    id: 79,
    title: 'Fix the task counter',
    role: 'Frontend',
    status: 'Done',
    note: 'Verified counts after applying filters.',
    model: 'Sonnet 4.5',
  },
  {
    id: 78,
    title: 'Add status filters',
    role: 'Frontend',
    status: 'Done',
    note: 'Enabled filtering by task status.',
    model: 'Sonnet 4.5',
  },
]
export type Step = [minute: number, label: string, type: 'work' | 'check' | 'fail']
export const timeline: Record<number, Step[]> = {
  '87': [
    [39, 'Validating task IDs', 'work'],
    [41, 'Running worktree tests', 'check'],
  ],
  '88': [
    [34, 'Updating the task detail view', 'work'],
    [37, 'Checking long notes', 'check'],
    [39, 'Adjusting the layout', 'work'],
  ],
  '89': [
    [31, 'First check timed out', 'fail'],
    [35, 'Second check timed out', 'fail'],
    [40, 'Third check timed out', 'fail'],
  ],
}
export type RunEvent = [minute: number, id: number, label: string, status: Status]
export const activity: RunEvent[] = [
  [41, 87, 'Tests started', 'Running'],
  [40, 89, 'Check failed', 'Blocked'],
  [39, 88, 'Checked long notes', 'Done'],
  [39, 87, 'Started work', 'Running'],
  [35, 89, 'Check failed', 'Blocked'],
  [34, 88, 'Started work', 'Running'],
  [31, 89, 'Check failed', 'Blocked'],
  [29, 86, 'Task completed', 'Done'],
  [21, 85, 'Task completed', 'Done'],
]
export const completed: RunEvent[] = [
  [42, 92, 'Release complete', 'Done'],
  [40, 91, 'Audit passed', 'Done'],
  [35, 89, 'Tests passed', 'Done'],
  [33, 90, 'CLI linked', 'Done'],
  [30, 87, 'Validation passed', 'Done'],
]

export const time = (minute: number) => '09:' + String(minute).padStart(2, '0')

export function effectiveModel(task: Task, choices: Assignments): Model {
  return task.status === 'Queued' ? assignment(task.role, choices).model : task.model
}

export function search(tasks: Task[], choices: Assignments, filter: Filter, query: string) {
  const q = query.trim().toLowerCase()
  return tasks.filter(
    (t) =>
      (filter === 'All' || filter === t.status) &&
      ['#' + t.id, t.role, t.title, effectiveModel(t, choices)].join(' ').toLowerCase().includes(q),
  )
}

export type Dependency = { source: Task | 'release-checks'; waiting: Task[] }

export function dependencyGroups(tasks: Task[], matches: Task[], query: string): Dependency[] {
  const groups = new Map<Dependency['source'], Task[]>()
  const byId = new Map(tasks.map((task) => [task.id, task]))
  const matched = new Set(matches)
  const releaseMatch = 'release checks'.includes(query.trim().toLowerCase())

  for (const task of tasks) {
    if (task.status !== 'Queued' || task.waitsFor === undefined) continue
    const source = task.waitsFor === 'release-checks' ? task.waitsFor : byId.get(task.waitsFor)
    if (!source) continue
    const sourceMatches = source === 'release-checks' ? releaseMatch : matched.has(source)
    if (!sourceMatches && !matched.has(task)) continue
    const waiting = groups.get(source) ?? []
    waiting.push(task)
    groups.set(source, waiting)
  }

  return Array.from(groups, ([source, waiting]) => ({ source, waiting }))
}

export function finish(tasks: Task[], choices: Assignments): Task[] {
  return tasks.map((t) => ({
    ...t,
    status: 'Done',
    note: 'All checks passed for this task.',
    model: effectiveModel(t, choices),
  }))
}
