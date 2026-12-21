import type { ReactNode } from 'react'
import { ChevronRight } from 'lucide-react'
import { Button } from './Button'

interface Props {
  id?: string
  children: ReactNode
  leading?: ReactNode
  trailing?: ReactNode
  description?: ReactNode
  chevron?: boolean
  className?: string
  disabled?: boolean
  onClick: () => void
}

export function ListRow({
  id,
  children,
  leading,
  trailing,
  description,
  chevron = true,
  className = '',
  disabled,
  onClick,
}: Props) {
  return (
    <Button id={id} className={('line ' + className).trim()} onClick={onClick} disabled={disabled}>
      {leading}
      <span className="grow">
        {children}
        {description && <small>{description}</small>}
      </span>
      {trailing}
      {chevron && <ChevronRight size={16} />}
    </Button>
  )
}
