import { useEffect, useState } from 'react'
import { z } from 'zod'
import { AppearanceCard } from '../components/settings/AppearanceCard'
import { useShellAppearance } from '../components/settings/useAppearance'
import { Button } from '../components/ui/Button'
import { Card } from '../components/ui/Card'
import { Dialog } from '../components/ui/Dialog'
import { Notice } from '../components/ui/Notice'
import { Select } from '../components/ui/Select'
import { Skeleton } from '../components/ui/Skeleton'
import { Switch } from '../components/ui/Switch'
import { api, ApiError } from './client'
import { HostTools } from './HostTools'
import { NumberSetting } from './NumberSetting'
import { PROJECT_SETTINGS, settingError } from './project-settings'
import { Technical } from './technical/Technical'
import type { Session } from './contract'
import { goTo, readRoute } from './view'

const settings = z.object({
  values: z
    .record(z.string(), z.number())
    .refine((values) => PROJECT_SETTINGS.every(({ key }) => key in values)),
})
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

const stack = { display: 'grid', gap: 'var(--gap)', alignItems: 'start' }
const fields = { ...stack, gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 14rem), 1fr))' }

function useProjectSection<T>(path: string, schema: z.ZodType<T>, enabled: boolean) {
  const [saved, setSaved] = useState<T>()
  const [error, setError] = useState('')
  const [result, setResult] = useState('')
  const [busy, setBusy] = useState(false)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    if (!enabled) return
    let active = true
    setError('')
    setSaved(undefined)
    async function load() {
      try {
        const value = schema.parse(await api(path))
        if (active) setSaved(value)
      } catch {
        if (active)
          setError('Could not load ' + (path === 'home' ? 'Home layout.' : 'project settings.'))
      }
    }
    void load()
    return () => {
      active = false
    }
  }, [path, schema, enabled, attempt])

  async function save(payload: T, message: string) {
    if (!enabled || busy || !navigator.onLine) return
    setBusy(true)
    setResult('')
    setError('')
    try {
      setSaved(schema.parse(await api(path, 'PUT', payload)))
      setResult(message)
    } catch (err) {
      setError(
        err instanceof ApiError && err.status < 500
          ? err.message
          : 'Save outcome unknown. Reload the current values before trying again.',
      )
    } finally {
      setBusy(false)
    }
  }

  const feedback =
    error && enabled ? (
      <Notice error>
        {error}
        <Button variant="link" disabled={!enabled} onClick={() => setAttempt(attempt + 1)}>
          Reload
        </Button>
      </Notice>
    ) : result ? (
      <Notice onDismiss={() => setResult('')}>{result}</Notice>
    ) : !saved && enabled ? (
      <Skeleton rows={6} />
    ) : null

  return { saved, save, busy, feedback, clear: () => setResult(''), failed: !!error }
}

interface Props {
  session: Session
  offline: boolean
}

export function LiveSettings({ session, offline }: Props) {
  const appearance = useShellAppearance()
  const owner = session.owner
  const locked = !owner || offline
  const project = useProjectSection('settings', settings, !offline)
  const home = useProjectSection('home', layout, !locked)
  const [draft, setDraft] = useState<Record<string, string>>({})
  const [homeDraft, setHomeDraft] = useState<z.infer<typeof layout>>()
  const [confirm, setConfirm] = useState<'settings' | 'home'>()
  const values = project.saved?.values
  const current = homeDraft ?? home.saved
  const busy = project.busy || home.busy
  const changed = PROJECT_SETTINGS.filter(
    ({ key }) => key in draft && Number(draft[key]) !== values?.[key],
  )
  const invalid = changed.some((field) => settingError(field, Number(draft[field.key])))
  const homeChanged =
    current &&
    home.saved &&
    (current.density !== home.saved.density || current.tiles.join() !== home.saved.tiles.join())

  useEffect(() => setConfirm(undefined), [locked])
  useEffect(() => setDraft({}), [values, locked])
  useEffect(() => setHomeDraft(undefined), [home.saved, locked])

  function save() {
    setConfirm(undefined)
    if (busy || locked) return
    if (confirm === 'home' && current && homeChanged) {
      void home.save(current, 'Home layout saved for everyone.')
    } else if (confirm === 'settings' && changed.length && !invalid) {
      const patch = Object.fromEntries(changed.map(({ key }) => [key, Number(draft[key])]))
      void project.save({ values: patch }, 'Project settings saved for everyone.')
    }
  }

  // The closed Technical area replaces these sections only while its link is open.
  const technical = readRoute().technical
  if (technical) {
    return (
      <Technical screen={technical} data={session.snapshot} owner={session.owner} offline={offline} />
    )
  }

  return (
    <div
      className="live-settings"
      style={{ ...stack, maxWidth: '76rem', gridTemplateColumns: 'minmax(0, 1fr)' }}
    >
      <section aria-labelledby="browser-heading">
        <h2 id="browser-heading">This browser</h2>
        <p>Appearance stays in this browser.</p>
        {appearance.warning && <Notice error>{appearance.warning}</Notice>}
        <AppearanceCard appearance={appearance} />
      </section>
      <section aria-labelledby="project-heading">
        <h2 id="project-heading">Project</h2>
        <p>
          Changes apply to everyone.
          {!owner
            ? ' Read-only. To change project settings, run nativ studio in a terminal.'
            : offline
              ? ' Reconnect to edit project settings.'
              : ''}
        </p>
        <div className="monitor-grid" style={{ alignItems: 'start' }}>
          <Card>
            <div style={stack}>
              <h3>Project settings</h3>
              {values && (
                <>
                  <div style={fields}>
                    {PROJECT_SETTINGS.map((setting) => (
                      <NumberSetting
                        key={setting.key}
                        setting={setting}
                        value={draft[setting.key] ?? String(values[setting.key])}
                        disabled={locked || busy || project.failed}
                        onChange={(value) => {
                          project.clear()
                          setDraft({ ...draft, [setting.key]: value })
                        }}
                      />
                    ))}
                  </div>
                  <Button
                    variant="primary"
                    loading={project.busy}
                    disabled={locked || busy || project.failed || !changed.length || invalid}
                    onClick={() => setConfirm('settings')}
                  >
                    Save project settings
                  </Button>
                </>
              )}
              {!values && offline && <small>Reconnect to load project settings.</small>}
              {project.feedback}
            </div>
          </Card>
          <Card>
            <div style={stack}>
              <h3>Home layout</h3>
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
                    disabled={locked || busy || home.failed}
                    onChange={(event) => {
                      home.clear()
                      setHomeDraft({ ...current, density: event.target.value })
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
                        disabled={locked || busy || home.failed}
                        onChange={(show) => {
                          home.clear()
                          const selected = show
                            ? [...current.tiles, id]
                            : current.tiles.filter((tile) => tile !== id)
                          setHomeDraft({ ...current, tiles: selected })
                        }}
                      />
                    ))}
                  </div>
                  <Button
                    variant="primary"
                    loading={home.busy}
                    disabled={locked || busy || home.failed || !homeChanged}
                    onClick={() => setConfirm('home')}
                  >
                    Save Home layout
                  </Button>
                </>
              )}
              {owner && home.feedback}
            </div>
          </Card>
        </div>
      </section>
      <section aria-labelledby="technical-entry-heading">
        <h2 id="technical-entry-heading">Technical</h2>
        <p>Worktrees, code changes, runs and logs for developers on this computer.</p>
        <Button
          variant="secondary"
          onClick={() =>
            goTo({ page: 'Settings', tasksTab: 'board', filter: 'All', technical: 'list', stack: [] })
          }
        >
          Open technical tools
        </Button>
      </section>
      <HostTools />
      {confirm && !locked && (
        <Dialog labelledBy="confirm-settings" onClose={() => setConfirm(undefined)}>
          <div className="card" style={{ maxWidth: '26rem' }}>
            <h2 id="confirm-settings">Save changes for everyone?</h2>
            {confirm === 'home' && current ? (
              <p>
                Home will use {current.density} density and show{' '}
                {current.tiles.map((id) => tiles[id] ?? id).join(', ') || 'no tiles'}.
              </p>
            ) : (
              changed.map(({ key, label, unit }) => (
                <p key={key}>
                  {label} will change from {values?.[key]} to {draft[key]} {unit}.
                </p>
              ))
            )}
            <div className="flex">
              <Button variant="link" onClick={() => setConfirm(undefined)}>
                Cancel
              </Button>
              <Button variant="primary" disabled={busy} onClick={save}>
                Save for everyone
              </Button>
            </div>
          </div>
        </Dialog>
      )}
    </div>
  )
}
