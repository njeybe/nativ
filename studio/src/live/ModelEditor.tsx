import { useState } from 'react'
import { Check } from 'lucide-react'
import { Button } from '../components/ui/Button'
import { Select } from '../components/ui/Select'
import { Notice } from '../components/ui/Notice'
import { RoleMark } from './RoleMark'
import { describe, inheritedRoles, label, settingFor, taskRole } from './summary'
import { jobOf } from './role-names'
import type { Assignment, Change, Snapshot } from './contract'

interface Props {
  initial: Assignment
  data: Snapshot
  locked?: string
  save: (change: Change) => Promise<void>
}

export function ModelEditor({ initial, data, locked, save }: Props) {
  const [expected] = useState(initial)
  const [draft, setDraft] = useState(initial)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const stale = JSON.stringify(expected) !== JSON.stringify(initial)
  const selected = data.models.findIndex((m) => m.provider === draft.provider && m.id === draft.model)
  const model = data.models[selected]
  const changed = JSON.stringify(draft) !== JSON.stringify(expected)
  const inherited = initial.role === 'worker' ? inheritedRoles(data).map(label) : []
  const affected = data.tasks.filter((t) => t.status === 'Queued' && taskRole(t) === initial.role)
  const runs = data.lanes.filter((l) => settingFor(l.role, data.roles)?.role === initial.role)
  const blocked = !!locked || saving || stale
  const valid = model && (!draft.effort || model.efforts.includes(draft.effort))
  return (
    <form
      onSubmit={async (event) => {
        event.preventDefault()
        if (!changed || blocked || !valid) return
        setSaving(true)
        setError('')
        try {
          await save({ expected, next: draft })
        } catch (err) {
          setError(err instanceof Error ? err.message : 'Check the current assignment before retrying.')
        } finally {
          setSaving(false)
        }
      }}
    >
      <h2 id="detail-title">
        <RoleMark role={initial.role} />
        {jobOf(initial.role).name}
      </h2>
      <p>Current setting · {describe(initial)}</p>
      <p>Running work keeps its model. A change applies to future work.</p>
      {runs.map((run) => {
        const task = data.tasks.find((t) => t.id === run.task)
        return (
          <div className="unchanged" key={run.id}>
            {task?.title ?? 'Active session'} · {jobOf(run.role).name} stays on{' '}
            {run.model ?? 'its current model'}.
          </div>
        )
      })}
      {inherited.length > 0 && <p>Also affects {inherited.join(', ')}.</p>}
      <p>
        {affected.length
          ? affected.length +
            ' queued ' +
            (affected.length === 1 ? 'task uses' : 'tasks use') +
            ' this setting.'
          : 'Applies only to future runs.'}
      </p>
      {locked ? (
        <Notice>{locked}</Notice>
      ) : (
        <>
          <Select
            label="Provider and model"
            value={selected}
            disabled={blocked}
            onChange={(e) => {
              const next = data.models[Number(e.target.value)]
              setDraft({
                ...draft,
                provider: next.provider,
                model: next.id,
                effort: draft.effort && next.efforts.includes(draft.effort) ? draft.effort : null,
              })
              setError('')
            }}
          >
            {selected < 0 && (
              <option value="-1" disabled>
                Choose an available model
              </option>
            )}
            {data.models.map((m, index) => (
              <option key={m.provider + '/' + m.id} value={index}>
                {m.provider} · {m.id}
              </option>
            ))}
          </Select>
          <Select
            label="Reasoning effort"
            value={draft.effort ?? ''}
            disabled={blocked || !model?.efforts.length}
            onChange={(e) =>
              setDraft({ ...draft, effort: model.efforts.find((v) => v === e.target.value) ?? null })
            }
          >
            <option value="">Provider default</option>
            {model?.efforts.map((value) => (
              <option key={value} value={value}>
                {label(value)}
              </option>
            ))}
          </Select>
          {stale ? (
            <Notice error>nativ now reports {describe(initial)}. Reopen this role to review it.</Notice>
          ) : (
            error && <Notice error>{error}</Notice>
          )}
          <Button
            type="submit"
            variant="primary"
            loading={saving}
            disabled={blocked || !changed || !valid}
          >
            Save for future runs <Check size={16} />
          </Button>
        </>
      )}
    </form>
  )
}
