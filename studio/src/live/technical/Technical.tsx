import { useEffect } from 'react'
import { ArrowLeft, FileCode2, GitBranch, Terminal, X, type LucideIcon } from 'lucide-react'
import { Button } from '../../components/ui/Button'
import { Card } from '../../components/ui/Card'
import { ListRow } from '../../components/ui/ListRow'
import type { Snapshot } from '../contract'
import { goTo, type Route, type TechnicalScreen, type TechnicalTool } from '../view'
import { Risk } from './Risk'
import { Runs } from './Runs'
import { WorktreeTools } from './WorktreeTools'
import './technical.css'

interface Props {
  screen: TechnicalScreen
  data: Snapshot
  owner: boolean
  offline: boolean
}

const tools: { id: TechnicalTool; title: string; text: string; icon: LucideIcon }[] = [
  {
    id: 'worktrees',
    title: 'Worktrees',
    text: 'Review, merge or remove separate copies of work.',
    icon: GitBranch,
  },
  {
    id: 'risk',
    title: 'Code changes and file risk',
    text: 'See the files that need review first.',
    icon: FileCode2,
  },
  {
    id: 'runs',
    title: 'Transcripts and raw logs',
    text: 'Read the steps and output for a run.',
    icon: Terminal,
  },
]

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
          {tools.map(({ id, title, text, icon: Icon }) => (
            <li key={id}>
              <ListRow
                description={text}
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

function ToolPage({ screen, data, owner, offline }: Props & { screen: TechnicalTool }) {
  const tool = tools.find((item) => item.id === screen)
  return (
    <div className="technical-page">
      <div className="technical-bar">
        <Button variant="link" onClick={() => goTo(settingsRoute('list'))}>
          <ArrowLeft size={18} />
          Technical
        </Button>
      </div>
      <p id="technical-tool-title" tabIndex={-1} className="technical-kicker">
        {tool?.title}
      </p>
      {screen === 'worktrees' && <WorktreeTools data={data} owner={owner} offline={offline} />}
      {screen === 'risk' && <Risk data={data} owner={owner} offline={offline} />}
      {screen === 'runs' && <Runs data={data} offline={offline} />}
    </div>
  )
}

// Settings → Technical: the list when opened, then one tool at a time.
export function Technical({ screen, data, owner, offline }: Props) {
  useEffect(() => {
    // Each screen opens on its heading, as the guide asks.
    const id = screen === 'list' ? 'technical-title' : 'technical-tool-title'
    document.getElementById(id)?.focus()
  }, [screen])
  if (screen === 'list') return <ToolList />
  return <ToolPage screen={screen} data={data} owner={owner} offline={offline} />
}
