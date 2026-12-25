import type { ReactNode } from 'react'
import { Button } from './Button'

interface Props {
  children: ReactNode
  className?: string
  onClick?: () => void
}

export function Card({ children, className = '', onClick }: Props) {
  const classes = ('card ' + className).trim()
  return onClick ? (
    <Button className={classes} onClick={onClick}>
      {children}
    </Button>
  ) : (
    <section className={classes}>{children}</section>
  )
}
