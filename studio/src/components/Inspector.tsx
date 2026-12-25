import type { ReactNode } from 'react'
import { Sheet } from './ui/Sheet'

interface Props {
  children: ReactNode
  back: () => void
  close: () => void
  label: string
  editing: boolean
}
export function Inspector({ children, back, close, label, editing }: Props) {
  return (
    <Sheet
      className="inspector"
      labelledBy="detail-title"
      backLabel={label}
      onClose={close}
      onBack={back}
    >
      <div className="detail" key={editing ? 'model' : 'task'}>
        {children}
      </div>
    </Sheet>
  )
}
