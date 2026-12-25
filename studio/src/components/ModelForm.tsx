import { Button } from './ui/Button'
import { Select } from './ui/Select'
import { Switch } from './ui/Switch'
import { ChoiceGroup } from './ui/ChoiceGroup'
import { useState } from 'react'
import { Check, GitFork } from 'lucide-react'
import {
  isSubagent,
  specialties,
  models,
  efforts,
  assignment,
  type Role,
  type Choice,
  type Model,
} from '../data/models'
import type { Studio } from '../studio'
import { Mark } from './Mark'

interface Props {
  role: Role
  studio: Studio
  save: (choice: Choice | null) => void
}
export function ModelForm({ role, studio, save }: Props) {
  const { choices, locked, offline } = studio
  const [inherit, setInherit] = useState(!choices[role])
  const [choice, setChoice] = useState(assignment(role, choices))
  const worker = assignment('Worker', choices)
  const run = studio.tasks.find((t) => t.role === role && t.status === 'Running')
  const affected = specialties.filter((subagent) => !choices[subagent])
  const option = inherit ? worker : choice
  const old = choices[role]
  const changed = inherit ? old !== null : old?.model !== choice.model || old?.effort !== choice.effort
  return (
    <form
      className="model-form"
      onSubmit={(e) => {
        e.preventDefault()
        if (!locked && changed) save(inherit ? null : choice)
      }}
    >
      <h2 id="detail-title">
        <Mark role={role} />
        {role === 'Worker' ? 'Worker default' : role}
      </h2>
      <p>
        {run
          ? 'Task #' + run.id + ' stays on ' + run.model + ' until it finishes.'
          : 'Only future runs use this setting.'}
      </p>
      {isSubagent(role) && (
        <Switch
          className="inherit-choice"
          label="Use Worker default"
          help={worker.model + ' · ' + worker.effort + ' effort'}
          checked={inherit}
          disabled={locked}
          onChange={setInherit}
        />
      )}
      <Select
        label="Provider and model"
        value={option.model}
        disabled={locked || inherit}
        onChange={(e) => setChoice({ ...choice, model: e.target.value as Model })}
      >
        {models.map((m) => (
          <option key={m.name} value={m.name}>
            {m.provider} · {m.name}
          </option>
        ))}
      </Select>
      <ChoiceGroup
        label="Effort"
        options={efforts}
        value={option.effort}
        disabled={locked || inherit}
        onChange={(effort) => setChoice({ ...choice, effort })}
      />
      {role === 'Worker' && (
        <section className="affected-roles">
          <h3>
            <GitFork size={17} />
            {affected.length} {affected.length === 1 ? 'subagent uses' : 'subagents use'} this default
          </h3>
          {affected.length > 0 && <p>{new Intl.ListFormat('en').format(affected)}</p>}
        </section>
      )}
      {locked ? (
        <p>{offline ? 'Reconnect to change models.' : 'Read-only. To change models, run nativ studio in a terminal.'}</p>
      ) : (
        <>
          <Button variant="primary" type="submit" disabled={!changed}>
            Save for future runs <Check size={18} />
          </Button>
          <small className="local">Demo settings stay in this browser.</small>
        </>
      )}
    </form>
  )
}
