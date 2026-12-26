import { Terminal } from 'lucide-react'
import { AppearanceCard } from '../components/settings/AppearanceCard'
import { useShellAppearance } from '../components/settings/useAppearance'
import { Card } from '../components/ui/Card'
import { ListRow } from '../components/ui/ListRow'
import { Notice } from '../components/ui/Notice'
import type { Session } from './contract'
import { Technical } from './technical/Technical'
import { goTo, readRoute } from './view'
import './settings-page.css'

interface Props {
  session: Session
  offline: boolean
}

export function LiveSettings({ session, offline }: Props) {
  const appearance = useShellAppearance()
  // The closed Technical area replaces this page only while its link is open.
  const technical = readRoute().technical
  if (technical) {
    return (
      <Technical screen={technical} data={session.snapshot} owner={session.owner} offline={offline} />
    )
  }

  return (
    <div className="live-settings live-settings-sheet">
      <Card className="settings-panel">
        <p className="settings-kicker">Project settings</p>
        <h2>{session.snapshot.project}</h2>
        <div className="settings-rows">
          <ListRow
            description="Code copies, code changes, logs, benchmarks and provider access."
            trailing={<Terminal size={18} aria-hidden="true" />}
            onClick={() =>
              goTo({ page: 'Settings', tasksTab: 'board', filter: 'All', technical: 'list', stack: [] })
            }
          >
            <b>Technical</b>
          </ListRow>
        </div>
      </Card>
      <section aria-label="Appearance">
        <p>Appearance stays in this browser.</p>
        {appearance.warning && <Notice error>{appearance.warning}</Notice>}
        <AppearanceCard appearance={appearance} />
      </section>
    </div>
  )
}
