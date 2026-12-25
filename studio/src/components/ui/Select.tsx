import type { ComponentProps } from 'react'
import { FormField, type FieldProps } from './FormField'

type Props = FieldProps & ComponentProps<'select'>

export function Select({ label, id, help, error, layout, className, ...props }: Props) {
  return (
    <FormField {...{ label, id, help, error, layout, className }}>
      {(field) => <select {...props} {...field} />}
    </FormField>
  )
}
