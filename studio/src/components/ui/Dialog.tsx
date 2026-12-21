import { useLayoutEffect, useRef, type ReactNode } from 'react'

type Props = ({ label: string; labelledBy?: never } | { labelledBy: string; label?: never }) & {
  children: ReactNode
  className?: string
  onClose: () => void
  onCancel?: () => void
}

export function Dialog({
  label,
  labelledBy,
  children,
  onClose,
  onCancel = onClose,
  className = '',
}: Props) {
  const ref = useRef<HTMLDialogElement>(null)
  useLayoutEffect(() => {
    const dialog = ref.current!
    const trigger = document.activeElement
    dialog.showModal()
    return () => {
      dialog.close()
      if (trigger instanceof HTMLElement && trigger.isConnected) trigger.focus({ preventScroll: true })
    }
  }, [])

  return (
    <dialog
      ref={ref}
      className={('dialog ' + className).trim()}
      aria-label={label}
      aria-labelledby={labelledBy}
      onCancel={(event) => {
        event.preventDefault()
        onCancel()
      }}
      onClick={(event) => {
        if (event.target !== event.currentTarget) return
        const rect = event.currentTarget.getBoundingClientRect()
        if (
          event.clientX < rect.left ||
          event.clientX > rect.right ||
          event.clientY < rect.top ||
          event.clientY > rect.bottom
        )
          onClose()
      }}
    >
      {children}
    </dialog>
  )
}
