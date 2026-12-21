import { Button } from './Button'

interface Props<T extends string> {
  label: string
  options: readonly T[]
  value: T
  onChange: (value: T) => void
  disabled?: boolean
  compact?: boolean
}

export function ChoiceGroup<T extends string>({
  label,
  options,
  value,
  onChange,
  disabled,
  compact,
}: Props<T>) {
  return (
    <fieldset className={compact ? 'switcher' : 'choices'} disabled={disabled}>
      <legend className={compact ? 'sr-only' : undefined}>{label}</legend>
      <div>
        {options.map((option) => (
          <Button key={option} aria-pressed={value === option} onClick={() => onChange(option)}>
            {option}
          </Button>
        ))}
      </div>
    </fieldset>
  )
}
