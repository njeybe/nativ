import { Input } from '../components/ui/Input'
import { settingError, type ProjectSetting } from './project-settings'

interface Props {
  setting: ProjectSetting
  value: string
  disabled: boolean
  onChange: (value: string) => void
}

export function NumberSetting({ setting, value, disabled, onChange }: Props) {
  const { label, unit, help, min, max, step } = setting
  return (
    <Input
      label={label}
      help={help + ' ' + min + ' to ' + max + ' ' + unit + '.'}
      error={settingError(setting, Number(value)) ?? undefined}
      type="number"
      inputMode="numeric"
      min={min}
      max={max}
      step={step}
      value={value}
      disabled={disabled}
      onChange={(event) => onChange(event.target.value)}
    />
  )
}
