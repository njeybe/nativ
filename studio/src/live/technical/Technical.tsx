import { type ComponentType, useEffect } from 'react'
import {
  Activity,
  ArrowLeft,
  Coins,
  FileCode2,
  Gauge,
  GitBranch,
  KeyRound,
  Plus,
  ShieldCheck,
  Terminal,
  X,
  type LucideIcon,
} from 'lucide-react'
import { Button } from '../../components/ui/Button'
import { Card } from '../../components/ui/Card'
import { ListRow } from '../../components/ui/ListRow'
import { Notice } from '../../components/ui/Notice'
import type { Snapshot } from '../contract'
import { Runs as RunTimeline } from '../Runs'
import { AddTask } from '../tasks/AddTask'
import { goTo, viewOf, type Route, type TechnicalScreen, type TechnicalTool } from '../view'
import { Benchmarks } from './Benchmarks'
import { Providers } from './Providers'
import { Risk } from './Risk'
import { Runs } from './Runs'
import { Triage } from './Triage'
import { Usage } from './Usage'
import { WorktreeTools } from './WorktreeTools'
import './providers.css'
import './technical.css'

interface Props {
  screen: TechnicalScreen
  data: Snapshot
  owner: boolean
  offline: boolean
}

interface ToolProps {
  data: Snapshot
  owner: boolean
  offline: boolean
}

interface Tool {
  id: TechnicalTool
  title: string
  line: string
  icon: LucideIcon
  component: ComponentType<ToolProps>
}

// One row per built tool, in the design's order. A tool with no component yet has no row.
const tools: Tool[] = [
  {
    id: 'worktrees',
    title: 'Worktrees',
    line: 'Review, merge or remove separate copies of work.',
    icon: GitBranch,
    component: WorktreeTools,
  },
  {
    id: 'risk',
    title: 'Code changes and file risk',
    line: 'See the files that need review first.',
    icon: FileCode2,
    component: Risk,
  },
  {
    id: 'usage',
    title: 'Usage',
    line: 'See tokens and estimated cost by day, model and role.',
    icon: Coins,
    component: Usage,
  },
  {
    id: 'benchmarks',
    title: 'Benchmarks',
    line: 'See first tries by milestone and the latest benchmark report.',
    icon: Gauge,
    component: Benchmarks,
  },
  {
    id: 'runs',
    title: 'Transcripts and raw logs',
    line: 'Read the steps and output for a run.',
    icon: Terminal,
    component: Runs,
  },
  {
    id: 'timeline',
    title: 'Agent run timeline',
    line: 'See when each agent ran, and the models it used.',
    icon: Activity,
    component: Timeline,
  },
  {
    id: 'providers',
    title: 'Providers and keys',
    line: 'Connect the AI tools and keys this project uses.',
    icon: KeyRound,
    component: Providers,
  },
  {
    id: 'triage',
    title: 'Triage',
    line: 'Check escalations and choose how Studio fixes what it can.',
    icon: ShieldCheck,
    component: Triage,
  },
  {
    id: 'add',
    title: 'Add task',
    line: 'Ask the architect to plan a task, or run one command in the terminal.',
    icon: Plus,
    component: AddTaskTool,
  },
]

function Timeline({ data, owner, offline }: ToolProps) {
  return <RunTimeline view={viewOf(data, offline)} canEdit={owner && !offline} />
}

function AddTaskTool({ owner }: ToolProps) {
  if (!owner) return <Notice>Read-only. To add tasks, run nativ studio in a terminal.</Notice>
  return <AddTask />
}

function settingsRoute(technical?: TechnicalScreen): Route {
  return { page: 'Settings', tasksTab: 'board', filter: 'All', technical, stack: [] }
}

function closeTools() {
  goTo({ page: 'Overview', tasksTab: 'board', filter: 'All', stack: [] })
}

function ToolList() {
  return (
    <div className="technical-page">
      <div className="technical-bar">
        <Button variant="link" onClick={() => goTo(settingsRoute())}>
          <ArrowLeft size={18} />
          Settings
        </Button>
        <Button onClick={closeTools}>
          <X size={18} />
          Close tools
        </Button>
      </div>
      <Card>
        <h2 id="technical-title" tabIndex={-1}>
          Technical
        </h2>
        <ul className="technical-list">
          {tools.map(({ id, title, line, icon: Icon }) => (
            <li key={id}>
              <ListRow
                description={line}
                trailing={<Icon size={18} aria-hidden="true" />}
                onClick={() => goTo(settingsRoute(id))}
              >
                <b>{title}</b>
              </ListRow>
            </li>
          ))}
        </ul>
      </Card>
    </div>
  )
}

function ToolPage({ tool, data, owner, offline }: ToolProps & { tool: Tool }) {
  const Component = tool.component
  return (
    <div className="technical-page">
      <div className="technical-bar">
        <Button variant="link" onClick={() => goTo(settingsRoute('list'))}>
          <ArrowLeft size={18} />
          Technical
        </Button>
      </div>
      <p id="technical-tool-title" tabIndex={-1} className="technical-kicker">
        {tool.title}
      </p>
      <Component data={data} owner={owner} offline={offline} />
    </div>
  )
}

// Settings → Technical: the list when opened, then one tool at a time.
export function Technical({ screen, data, owner, offline }: Props) {
  const tool = tools.find((item) => item.id === screen)
  useEffect(() => {
    // Each screen opens on its heading, as the guide asks.
    const id = tool ? 'technical-tool-title' : 'technical-title'
    document.getElementById(id)?.focus()
  }, [screen, tool])
  if (!tool) return <ToolList />
  return <ToolPage tool={tool} data={data} owner={owner} offline={offline} />
}
