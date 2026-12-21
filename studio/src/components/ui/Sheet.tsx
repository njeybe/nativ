import { useLayoutEffect, useRef, type ReactNode, type Touch } from 'react'
import { ChevronLeft, X } from 'lucide-react'
import { Button } from './Button'
import { IconButton } from './IconButton'
import { Dialog } from './Dialog'

interface Props {
  children: ReactNode
  labelledBy: string
  backLabel: string
  onBack: () => void
  onClose: () => void
  className?: string
}

export function Sheet({ children, backLabel, labelledBy, onBack, onClose, className = '' }: Props) {
  const back = useRef<HTMLButtonElement>(null)
  const start = useRef<Touch | null>(null)

  useLayoutEffect(() => {
    const dialog = back.current?.closest('dialog')
    if (dialog) dialog.scrollTop = 0
    back.current?.focus({ preventScroll: true })
  }, [backLabel])

  return (
    <Dialog className={'sheet ' + className} labelledBy={labelledBy} onClose={onClose} onCancel={onBack}>
      <div
        className="sheet-inner"
        onTouchStart={(e) => {
          start.current =
            e.touches.length === 1 && !(e.target as Element).closest('input,select')
              ? e.touches[0]
              : null
        }}
        onTouchCancel={() => {
          start.current = null
        }}
        onTouchEnd={(e) => {
          const point = start.current
          start.current = null
          if (!point) return
          const dx = e.changedTouches[0].clientX - point.clientX
          const dy = e.changedTouches[0].clientY - point.clientY
          if (dx > 80 && dx > 1.8 * Math.abs(dy)) onBack()
        }}
      >
        <header>
          <Button ref={back} variant="glass" className="back" onClick={onBack}>
            <ChevronLeft size={19} />
            {backLabel}
          </Button>
          <IconButton variant="glass" className="circle" label="Close details" onClick={onClose}>
            <X size={18} />
          </IconButton>
        </header>
        {children}
      </div>
    </Dialog>
  )
}
