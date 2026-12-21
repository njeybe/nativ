import type { ReactNode } from 'react'
import { X } from 'lucide-react'
import { IconButton } from './IconButton'

interface Props {
  children: ReactNode
  error?: boolean
  onDismiss?: () => void
}

export function Notice({ children, error, onDismiss }: Props) {
  return (
    <div className="message" role={error ? 'alert' : 'status'}>
      <span>{children}</span>
      {onDismiss && (
        <IconButton label="Dismiss" onClick={onDismiss}>
          <X size={16} />
        </IconButton>
      )}
    </div>
  )
}
