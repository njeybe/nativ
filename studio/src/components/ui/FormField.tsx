import { useId, type ReactNode } from 'react'

export interface FieldProps {
  label: string
  id?: string
  help?: string
  error?: string
  layout?: 'stacked' | 'inline' | 'hiddenLabel'
  className?: string
}

type ControlProps = {
  id: string
  'aria-describedby'?: string
  'aria-invalid'?: boolean
}

type Props = FieldProps & {
  icon?: ReactNode
  children: (props: ControlProps) => ReactNode
}

export function FormField({
  label,
  id,
  help,
  error,
  layout = 'stacked',
  className = '',
  icon,
  children,
}: Props) {
  const generated = useId()
  const control = id ?? generated
  const helpId = help ? control + '-help' : undefined
  const errorId = error ? control + '-error' : undefined
  return (
    <div className={`field ${layout} ${className}`.trim()}>
      <label htmlFor={control} className={layout === 'hiddenLabel' ? 'sr-only' : undefined}>
        {icon}
        {label}
      </label>
      {children({
        id: control,
        'aria-describedby': [helpId, errorId].filter(Boolean).join(' ') || undefined,
        'aria-invalid': error ? true : undefined,
      })}
      {help && <small id={helpId}>{help}</small>}
      {error && (
        <small id={errorId} role="alert">
          {error}
        </small>
      )}
    </div>
  )
}
