import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Button } from '../../components/ui/Button'
import { FormField } from '../../components/ui/FormField'

interface Props {
  label: string
  providerLabel: string
  disabled: boolean
  onSave: (key: string) => void
  onCancel: () => void
}

// The key is read once on submit and never kept in state; only whether the field has text is.
export function KeyForm({ label, providerLabel, disabled, onSave, onCancel }: Props) {
  const field = useRef<HTMLInputElement>(null)
  const [filled, setFilled] = useState(false)

  // Runs after the sheet has focused its own back button, so the field keeps focus.
  useEffect(() => {
    field.current?.focus()
    const clear = () => {
      if (field.current) field.current.value = ''
    }
    window.addEventListener('pagehide', clear)
    return () => {
      window.removeEventListener('pagehide', clear)
      clear()
    }
  }, [])

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!field.current) return
    const key = field.current.value.trim()
    field.current.value = ''
    setFilled(false)
    if (key) onSave(key)
  }

  function cancel() {
    if (field.current) field.current.value = ''
    setFilled(false)
    onCancel()
  }

  return (
    <form className="key-form" autoComplete="off" onSubmit={submit}>
      <p>Studio saves your key in the system credential store and sends it only to {providerLabel}.</p>
      <FormField label={label}>
        {(control) => (
          <input
            {...control}
            ref={field}
            type="password"
            autoComplete="off"
            disabled={disabled}
            onChange={(event) => setFilled(event.target.value.trim().length > 0)}
          />
        )}
      </FormField>
      <div className="technical-actions">
        <Button onClick={cancel}>Cancel</Button>
        <Button variant="primary" type="submit" disabled={disabled || !filled}>
          Save key
        </Button>
      </div>
    </form>
  )
}
