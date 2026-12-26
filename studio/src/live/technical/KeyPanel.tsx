import { useEffect, useState } from 'react'
import { Button } from '../../components/ui/Button'
import { Sheet } from '../../components/ui/Sheet'
import { ApiError, removeKey, requestKeyCode, saveKey, type KeyAction } from '../client'
import { CodeDialog } from './CodeDialog'
import { KeyForm } from './KeyForm'
import type { ProviderInfo } from './ProviderRow'

interface Props {
  provider: ProviderInfo
  onClose: () => void
  onChanged: () => void
}

interface Pending {
  action: KeyAction
  resolve: (code: string) => void
  reject: () => void
}

interface Result {
  tone: 'ok' | 'bad'
  text: string
}

// The host's own texts for a key set in the environment and a missing credential store.
const ENVIRONMENT_TEXT = 'An environment variable sets this key, so Studio cannot change it.'
const NO_STORE_TEXT = 'Core cannot reach the system credential store on this computer.'
const UNKNOWN_TEXT = 'Studio could not confirm the change. Check the provider list before trying again.'
const APPLIED_SIGNED_OUT = 'applied-signed-out'
const SIGNED_OUT_TEXT = 'The change may have been made, but this session ended. Sign in again and check.'

// The code was cancelled or expired, so the key was dropped and is typed again.
class CodeEnded extends Error {}

export function KeyPanel({ provider, onClose, onChanged }: Props) {
  const { id, label, state } = provider
  const connected = state === 'connected'
  const [pending, setPending] = useState<Pending>()
  const [busyText, setBusyText] = useState<string>()
  const [result, setResult] = useState<Result>()
  const [removing, setRemoving] = useState(false)
  const [environment, setEnvironment] = useState(false)
  const [noStore, setNoStore] = useState(false)
  const [wait, setWait] = useState(0)
  // A key from the environment is shown as set there, with no form, whatever the host said.
  const inEnvironment = environment || provider.keySource === 'environment'

  useEffect(() => {
    if (wait <= 0) return undefined
    const timer = setTimeout(() => setWait(wait - 1), 1000)
    return () => clearTimeout(timer)
  }, [wait])

  function askCode(action: KeyAction) {
    return new Promise<string>((resolve, reject) => {
      setPending({ action, resolve, reject: () => reject(new CodeEnded()) })
    })
  }

  function failure(error: unknown): Result | undefined {
    if (error instanceof CodeEnded) {
      return { tone: 'bad', text: 'No change was made. Type the key again and ask for a new code.' }
    }
    if (error instanceof ApiError && error.status === 429) {
      setWait(error.retryAfter ?? 0)
      return { tone: 'bad', text: error.message }
    }
    if (error instanceof ApiError && error.message === ENVIRONMENT_TEXT) {
      setEnvironment(true)
      return undefined
    }
    if (error instanceof ApiError && error.message === NO_STORE_TEXT) {
      setNoStore(true)
      return undefined
    }
    if (error instanceof ApiError && error.code === APPLIED_SIGNED_OUT) {
      return { tone: 'bad', text: SIGNED_OUT_TEXT }
    }
    if (error instanceof ApiError && error.status < 500) return { tone: 'bad', text: error.message }
    return { tone: 'bad', text: 'Reply lost. Check the latest state before trying again.' }
  }

  // Asks for the terminal code, then sends the change; a reply that never came is never sent again.
  async function changeWithCode(
    action: KeyAction,
    busy: string,
    run: (code: string) => Promise<string>,
  ) {
    setResult(undefined)
    let sent = false
    try {
      await requestKeyCode(action, id)
      const code = await askCode(action)
      setBusyText(busy)
      sent = true
      const outcome = await run(code)
      setResult(outcome === 'unknown' ? { tone: 'bad', text: UNKNOWN_TEXT } : undefined)
      return outcome
    } catch (error) {
      setResult(failure(error))
      return undefined
    } finally {
      setPending(undefined)
      setBusyText(undefined)
      if (sent) onChanged()
    }
  }

  async function save(key: string) {
    const outcome = await changeWithCode('save', `Checking the key with ${label}…`, (code) =>
      saveKey(id, key, code),
    )
    if (outcome === 'saved') setResult({ tone: 'ok', text: 'Key accepted and saved.' })
  }

  async function remove() {
    const outcome = await changeWithCode('remove', 'Removing the key…', (code) => removeKey(id, code))
    if (outcome !== 'removed') return
    setRemoving(false)
    setResult({ tone: 'ok', text: 'Key removed.' })
  }

  const busy = busyText !== undefined || wait > 0

  return (
    <Sheet labelledBy="key-panel-title" backLabel="Providers" onBack={onClose} onClose={onClose}>
      <h2 id="key-panel-title" tabIndex={-1}>
        {label}
      </h2>
      {inEnvironment && (
        <p>This key is set in your computer’s environment. You can only change it there.</p>
      )}
      {!inEnvironment && removing && (
        <section>
          <h3>Remove the {label} key?</h3>
          <p>
            The saved key will be removed from this computer, and a new key will be needed to use {label}{' '}
            again.
          </p>
          <div className="technical-actions">
            <Button autoFocus onClick={() => setRemoving(false)}>
              Cancel
            </Button>
            <Button variant="primary" disabled={busy} onClick={() => void remove()}>
              Remove key
            </Button>
          </div>
        </section>
      )}
      {!inEnvironment && !removing && noStore && (
        <p>
          This computer cannot save keys to its credential store. Set the key in the environment instead.
        </p>
      )}
      {!inEnvironment && !removing && !noStore && (
        <section>
          <h3>{connected ? 'Replace key' : 'Add key'}</h3>
          <KeyForm
            label="API key"
            providerLabel={label}
            disabled={busy}
            onSave={(key) => void save(key)}
            onCancel={onClose}
          />
        </section>
      )}
      {connected && !inEnvironment && !removing && (
        <Button variant="glass" disabled={busy} onClick={() => setRemoving(true)}>
          Remove key
        </Button>
      )}
      {busyText && <p role="status">{busyText}</p>}
      {wait > 0 && <p role="status">You can try again in {wait} seconds.</p>}
      {result && (
        <p role={result.tone === 'bad' ? 'alert' : 'status'} data-tone={result.tone}>
          {result.text}
        </p>
      )}
      {pending && (
        <CodeDialog
          action={pending.action}
          label={label}
          onSubmit={(code) => {
            pending.resolve(code)
            setPending(undefined)
          }}
          onCancel={() => {
            pending.reject()
            setPending(undefined)
          }}
        />
      )}
    </Sheet>
  )
}
