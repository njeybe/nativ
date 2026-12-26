import { useEffect, useState } from 'react'
import { z } from 'zod'
import { Button } from '../../components/ui/Button'
import { Card } from '../../components/ui/Card'
import { Dialog } from '../../components/ui/Dialog'
import { Notice } from '../../components/ui/Notice'
import { Skeleton } from '../../components/ui/Skeleton'
import { api, ApiError } from '../client'
import { NumberSetting } from '../NumberSetting'
import { PROJECT_SETTINGS, settingError } from '../project-settings'

const settings = z.object({
  values: z
    .record(z.string(), z.number())
    .refine((values) => PROJECT_SETTINGS.every(({ key }) => key in values)),
})

// Loads and saves one project section; the previous Studio's Home layout uses it too.
export function useProjectSection<T>(path: string, schema: z.ZodType<T>, enabled: boolean) {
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
  owner: boolean
  offline: boolean
}

export function ProjectLimits({ owner, offline }: Props) {
  const locked = !owner || offline
  const project = useProjectSection('settings', settings, !offline)
  const [draft, setDraft] = useState<Record<string, string>>({})
  const [confirm, setConfirm] = useState(false)
  const values = project.saved?.values
  const changed = PROJECT_SETTINGS.filter(
    ({ key }) => key in draft && Number(draft[key]) !== values?.[key],
  )
  const invalid = changed.some((field) => settingError(field, Number(draft[field.key])))

  useEffect(() => setConfirm(false), [locked])
  useEffect(() => setDraft({}), [values, locked])

  function save() {
    setConfirm(false)
    if (project.busy || locked || !changed.length || invalid) return
    const patch = Object.fromEntries(changed.map(({ key }) => [key, Number(draft[key])]))
    void project.save({ values: patch }, 'Project settings saved for everyone.')
  }

  return (
    <>
      <p>
        Changes apply to everyone.
        {!owner
          ? ' Read-only. To change project settings, run nativ studio in a terminal.'
          : offline
            ? ' Reconnect to edit project settings.'
            : ''}
      </p>
      <Card>
        <div className="technical-stack">
          {values && (
            <>
              <div className="technical-fields">
                {PROJECT_SETTINGS.map((setting) => (
                  <NumberSetting
                    key={setting.key}
                    setting={setting}
                    value={draft[setting.key] ?? String(values[setting.key])}
                    disabled={locked || project.busy || project.failed}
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
                disabled={locked || project.busy || project.failed || !changed.length || invalid}
                onClick={() => setConfirm(true)}
              >
                Save project settings
              </Button>
            </>
          )}
          {!values && offline && <small>Reconnect to load project settings.</small>}
          {project.feedback}
        </div>
      </Card>
      {confirm && !locked && (
        <Dialog labelledBy="confirm-limits" onClose={() => setConfirm(false)}>
          <div className="card technical-dialog">
            <h2 id="confirm-limits">Save changes for everyone?</h2>
            {changed.map(({ key, label, unit }) => (
              <p key={key}>
                {label} will change from {values?.[key]} to {draft[key]} {unit}.
              </p>
            ))}
            <div className="flex">
              <Button variant="link" onClick={() => setConfirm(false)}>
                Cancel
              </Button>
              <Button variant="primary" disabled={project.busy} onClick={save}>
                Save for everyone
              </Button>
            </div>
          </div>
        </Dialog>
      )}
    </>
  )
}
