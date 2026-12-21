import type { ReactNode } from 'react'
import { FormField, type FieldProps } from './FormField'
import { Button } from './Button'

type Props = Omit<FieldProps, 'layout'> & {
  icon?: ReactNode
  checked: boolean
  disabled?: boolean
  onChange: (checked: boolean) => void
}

export function Switch({ checked, disabled, onChange, className = '', ...field }: Props) {
  return (
    <FormField {...field} layout="inline" className={'switch ' + className}>
      {(control) => (
        <Button
          {...control}
          role="switch"
          aria-checked={checked}
          disabled={disabled}
          onClick={() => onChange(!checked)}
        >
          <span className="knob" aria-hidden="true" />
        </Button>
      )}
    </FormField>
  )
}
