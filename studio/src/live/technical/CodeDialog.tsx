import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Button } from '../../components/ui/Button'
import { Dialog } from '../../components/ui/Dialog'
import { Input } from '../../components/ui/Input'
import type { KeyAction } from '../client'

interface Props {
  action: KeyAction
  label: string
  onSubmit: (code: string) => void
  onCancel: () => void
}

// The key waits in the running change for two minutes at most; then the person types it again.
const CODE_MS = 120_000

const ACTION_TEXT: Record<KeyAction, string> = {
  save: 'add the key',
  remove: 'remove the key',
}

export function CodeDialog({ action, label, onSubmit, onCancel }: Props) {
  const [code, setCode] = useState('')
  const cancel = useRef(onCancel)
  const cancelButton = useRef<HTMLButtonElement>(null)
  cancel.current = onCancel

  // The dialog opens in its own layout effect, so the focus moves after that.
  useEffect(() => {
    cancelButton.current?.focus()
    const timer = setTimeout(() => cancel.current(), CODE_MS)
    return () => clearTimeout(timer)
  }, [])

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!/^\d{6}$/.test(code)) return
    onSubmit(code)
  }

  return (
    <Dialog labelledBy="key-code-title" onClose={onCancel}>
      <form className="key-code" autoComplete="off" onSubmit={submit}>
        <h2 id="key-code-title" tabIndex={-1}>
          Enter the code from the terminal
        </h2>
        <p>
          Studio printed a 6-digit code in the terminal where it runs, to {ACTION_TEXT[action]} for{' '}
          {label}. The code is valid for 2 minutes.
        </p>
        <Input
          label="Code"
          inputMode="numeric"
          autoComplete="off"
          maxLength={6}
          value={code}
          onChange={(event) => setCode(event.target.value.trim())}
        />
        <div className="technical-actions">
          <Button ref={cancelButton} onClick={onCancel}>
            Cancel
          </Button>
          <Button variant="primary" type="submit" disabled={!/^\d{6}$/.test(code)}>
            Check code
          </Button>
        </div>
      </form>
    </Dialog>
  )
}
