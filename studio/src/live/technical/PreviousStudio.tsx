import { useEffect, useState } from 'react'
import { z } from 'zod'
import { Button } from '../../components/ui/Button'
import { Card } from '../../components/ui/Card'
import { Dialog } from '../../components/ui/Dialog'
import { Select } from '../../components/ui/Select'
import { Switch } from '../../components/ui/Switch'
import { HostTools } from '../HostTools'
import { useProjectSection } from './ProjectLimits'

const layout = z.object({ tiles: z.array(z.string()), density: z.string() })
const tiles: Record<string, string> = {
  agents: 'Agents',
  usage: 'Usage',
  first: 'First try',
  milestone: 'Milestone',
  spend: 'Spend',
  mix: 'Provider mix',
  feed: 'Activity feed',
  worktrees: 'Worktrees',
}

interface Props {
  owner: boolean
  offline: boolean
}

export function PreviousStudio({ owner, offline }: Props) {
  const locked = !owner || offline
  const home = useProjectSection('home', layout, !locked)
  const [draft, setDraft] = useState<z.infer<typeof layout>>()
  const [confirm, setConfirm] = useState(false)
  const current = draft ?? home.saved
  const homeChanged =
    current &&
    home.saved &&
    (current.density !== home.saved.density || current.tiles.join() !== home.saved.tiles.join())

  useEffect(() => setConfirm(false), [locked])
  useEffect(() => setDraft(undefined), [home.saved, locked])

  function save() {
    setConfirm(false)
    if (home.busy || locked || !current || !homeChanged) return
    void home.save(current, 'Home layout saved for everyone.')
  }

  return (
    <>
      <p>Only the previous Studio uses these tools and the Home layout.</p>
      <HostTools />
      <section aria-labelledby="home-layout-heading">
        <h2 id="home-layout-heading">Home layout</h2>
        <p>Only the previous Studio uses this layout.</p>
        <Card>
          <div className="technical-stack">
            {!owner && (
              <small>
                Read-only. To view or change the Home layout, run nativ studio in a terminal.
              </small>
            )}
            {owner && offline && !current && <small>Reconnect to load the Home layout.</small>}
            {owner && current && (
              <>
                <Select
                  label="Density"
                  value={current.density}
                  disabled={locked || home.busy || home.failed}
                  onChange={(event) => {
                    home.clear()
                    setDraft({ ...current, density: event.target.value })
                  }}
                >
                  <option value="comfortable">Comfortable</option>
                  <option value="compact">Compact</option>
                </Select>
                <div>
                  <b>Visible tiles</b>
                  {Object.entries(tiles).map(([id, label]) => (
                    <Switch
                      key={id}
                      label={label}
                      checked={current.tiles.includes(id)}
                      disabled={locked || home.busy || home.failed}
                      onChange={(show) => {
                        home.clear()
                        const selected = show
                          ? [...current.tiles, id]
                          : current.tiles.filter((tile) => tile !== id)
                        setDraft({ ...current, tiles: selected })
                      }}
                    />
                  ))}
                </div>
                <Button
                  variant="primary"
                  loading={home.busy}
                  disabled={locked || home.busy || home.failed || !homeChanged}
                  onClick={() => setConfirm(true)}
                >
                  Save Home layout
                </Button>
              </>
            )}
            {owner && home.feedback}
          </div>
        </Card>
      </section>
      {confirm && !locked && current && (
        <Dialog labelledBy="confirm-home" onClose={() => setConfirm(false)}>
          <div className="card technical-dialog">
            <h2 id="confirm-home">Save changes for everyone?</h2>
            <p>
              Home will use {current.density} density and show{' '}
              {current.tiles.map((id) => tiles[id] ?? id).join(', ') || 'no tiles'}.
            </p>
            <div className="flex">
              <Button variant="link" onClick={() => setConfirm(false)}>
                Cancel
              </Button>
              <Button variant="primary" disabled={home.busy} onClick={save}>
                Save for everyone
              </Button>
            </div>
          </div>
        </Dialog>
      )}
    </>
  )
}
