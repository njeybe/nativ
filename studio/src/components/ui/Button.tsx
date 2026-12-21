import type { ComponentProps } from 'react'

export type ButtonProps = ComponentProps<'button'> & {
  variant?: 'plain' | 'primary' | 'secondary' | 'link' | 'glass'
  loading?: boolean
}

export function Button({
  variant = 'plain',
  loading,
  disabled,
  type = 'button',
  className = '',
  children,
  ...props
}: ButtonProps) {
  return (
    <button
      {...props}
      className={`button ${variant} ${className}`.trim()}
      type={type}
      aria-busy={loading || undefined}
      disabled={disabled || loading}
    >
      {loading && <span className="spinner" aria-hidden="true" />}
      {children}
    </button>
  )
}
