import type { ComponentProps, ReactNode } from 'react'
import { FormField, type FieldProps } from './FormField'

type Props = FieldProps & ComponentProps<'input'> & { icon?: ReactNode }

export function Input({ label, id, help, error, layout, className, icon, ...props }: Props) {
  return (
    <FormField {...{ label, id, help, error, layout, className }}>
      {(field) => (
        <div className="input-control">
          {icon}
          <input {...props} {...field} />
        </div>
      )}
    </FormField>
  )
}
