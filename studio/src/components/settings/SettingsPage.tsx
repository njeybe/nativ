import { ArrowRight, ArrowUpRight, MonitorSmartphone } from 'lucide-react'
import { release } from '../../data/tasks'
import type { Page } from '../../studio'
import { DemoStateSelect, type DemoControls, type Mode } from './DemoStateSelect'
import { Button } from '../ui/Button'
import { Card } from '../ui/Card'
import { Notice } from '../ui/Notice'
import { AppearanceCard } from './AppearanceCard'
import type { AppearanceControls } from './useAppearance'

const descriptions: Record<Mode, string> = {
  'In progress': 'Two agents are working. One task is blocked.',
  'All done': 'Every task in this release is complete.',
  Viewer: 'You can review work and model assignments in read-only mode.',
  Offline: 'You can browse the last snapshot. Model changes are paused.',
}

interface Props {
  appearance: AppearanceControls
  demo: DemoControls
  navigate: (page: Page) => void
}

export function SettingsPage({ appearance, demo, navigate }: Props) {
  const modifier = /Mac/.test(navigator.platform) ? '⌘' : 'Ctrl'
  return (
    <div className="page dashboard settings-page">
      <div className="dashboard-meta">
        <span>
          <MonitorSmartphone size={16} /> On this device
        </span>
        <Button onClick={() => navigate('Overview')}>
          Release {release} <ArrowUpRight size={15} />
        </Button>
      </div>
      {appearance.warning && <Notice error>{appearance.warning}</Notice>}
      <AppearanceCard appearance={appearance} />
      <div className="dashboard-side">
        <Card className="workspace-settings">
          <header>
            <h2>Demo workspace</h2>
          </header>
          <DemoStateSelect {...demo} />
          <p role="status">{descriptions[demo.mode]}</p>
          <Button variant="link" onClick={() => navigate('Models')}>
            Model assignments <ArrowRight size={16} />
          </Button>
        </Card>
        <Card className="shortcuts">
          <header>
            <h2>Keyboard shortcuts</h2>
          </header>
          <dl>
            <div>
              <dt>Find a task</dt>
              <dd>
                <kbd>{modifier}</kbd>
                <kbd>K</kbd>
              </dd>
            </div>
            <div>
              <dt>Toggle settings</dt>
              <dd>
                <kbd>{modifier}</kbd>
                <kbd>,</kbd>
              </dd>
            </div>
            <div>
              <dt>Close settings</dt>
              <dd>
                <kbd>Esc</kbd>
              </dd>
            </div>
          </dl>
        </Card>
      </div>
    </div>
  )
}
