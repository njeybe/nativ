import { useEffect, useRef, useState } from 'react'
import { Copy, RefreshCw } from 'lucide-react'
import { z } from 'zod'
import { Button } from '../../components/ui/Button'
import { useJob } from '../useJob'
import { unconfirmedOf } from './job-texts'
import { signInCommand, type SignInStatus } from './sign-in-steps'
import { useSignIn } from './useSignIn'

export const providerSchema = z.object({
  id: z.string(),
  label: z.string(),
  state: z.string(),
  fetchedAt: z.string(),
  keySource: z.enum(['environment', 'store']).optional(),
  models: z.array(z.object({ id: z.string(), label: z.string(), locked: z.boolean() })),
})
export type ProviderInfo = z.infer<typeof providerSchema>
const refreshResult = z.object({ providers: z.array(providerSchema) })

export function providersOf(result: unknown): ProviderInfo[] {
  return refreshResult.parse(result).providers
}

interface Status {
  word: string
  tone: 'ok' | 'wait' | 'bad'
  reason: string
}

// Without Core's key source the key row keeps its older text.
function keyReason(label: string, keySource: ProviderInfo['keySource']) {
  if (keySource === 'environment') return 'Key set in this computer’s environment.'
  if (keySource === 'store') return 'Key saved in the system credential store.'
  return `Key is set for ${label}.`
}

// Words for each connection state; the reason names the next step in plain words.
export function describe(provider: ProviderInfo): Status {
  const { label, state } = provider
  const cli = !provider.id.endsWith('-api')
  if (state === 'connected') {
    const reason = cli ? `Signed in with ${label}.` : keyReason(label, provider.keySource)
    return { word: 'Connected', tone: 'ok', reason }
  }
  if (state === 'signed-out') {
    const reason = cli ? `Sign in with ${label}.` : `Add a key to use ${label}.`
    return { word: 'Signed out', tone: 'wait', reason }
  }
  if (state === 'expired')
    return { word: 'Signed out', tone: 'wait', reason: `Sign in again with ${label}.` }
  if (state === 'not-installed') {
    return { word: 'Not installed', tone: 'wait', reason: `${label} wasn’t found on this computer.` }
  }
  if (state === 'unreachable') {
    return { word: 'Could not be checked', tone: 'bad', reason: `${label} didn’t respond.` }
  }
  return {
    word: 'Could not be checked',
    tone: 'bad',
    reason: 'Studio does not know this state. Refresh, or look in the terminal.',
  }
}

function lastChecked(fetchedAt: string) {
  const date = new Date(fetchedAt)
  if (Number.isNaN(date.getTime())) return 'Not checked yet'
  const time = date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
  return `Last checked ${time}`
}

function signText(status: SignInStatus, label: string) {
  if (status.state === 'starting') return 'Starting sign-in…'
  if (status.state === 'running') return 'Finish signing in through your browser.'
  if (status.state === 'lost') return 'Reply lost. Check the latest state before trying again.'
  if (status.state === 'failed') return status.message
  if (status.state !== 'done') return undefined
  return status.connected ? `${label} connected.` : `${label} is not connected yet.`
}

interface Props {
  provider: ProviderInfo
  canAct: boolean
  onChecked: (list: ProviderInfo[]) => void
  onKey: (provider: ProviderInfo) => void
}

export function ProviderRow({ provider, canAct, onChecked, onKey }: Props) {
  const { id, label, state } = provider
  const refresh = useJob('refresh', id)
  const sign = useSignIn(id)
  const [showCommand, setShowCommand] = useState(false)
  const [showModels, setShowModels] = useState(false)
  const [copyNote, setCopyNote] = useState('')
  const titleRef = useRef<HTMLHeadingElement>(null)
  const info = describe(provider)
  const checking = refresh.status.state === 'starting' || refresh.status.state === 'running'
  const unconfirmed = unconfirmedOf(refresh.status.state)
  const signing = sign.status.state === 'starting' || sign.status.state === 'running'
  const command = signInCommand(id)
  const available = provider.models.filter((model) => !model.locked)
  const unavailable = provider.models.filter((model) => model.locked)
  const count = `${available.length} ${available.length === 1 ? 'model' : 'models'}`

  useEffect(() => {
    if (refresh.status.state === 'done') onChecked(providersOf(refresh.status.result))
  }, [refresh.status, onChecked])

  useEffect(() => {
    if (sign.status.state !== 'done') return
    if (sign.status.connected) void refresh.start('providers/refresh', { provider: id })
    titleRef.current?.focus()
  }, [sign.status, id])

  async function copy(text: string) {
    try {
      await navigator.clipboard.writeText(text)
      setCopyNote('Command copied.')
    } catch {
      setCopyNote('Copy did not work. Select the command and copy it.')
    }
  }

  function refreshThis() {
    void refresh.start('providers/refresh', { provider: id })
  }

  const signNote = signText(sign.status, label)
  const cli = !id.endsWith('-api')
  const signedOut = state === 'signed-out' || state === 'expired'
  const connected = state === 'connected'
  const canConnect = signedOut && !!command
  const hint = signedOut && cli && !command ? `Sign in through ${label}, then refresh here.` : undefined
  const busy = !canAct || checking

  return (
    <li className="provider-row">
      <div className="provider-text">
        <div className="provider-head">
          <h4 tabIndex={-1} ref={titleRef}>
            {label}
          </h4>
          <span className="tech-tone" data-tone={info.tone}>
            {info.word}
          </span>
        </div>
        <p className="provider-note">{hint ?? info.reason}</p>
        <p className="provider-note">
          {connected && `${count} · `}
          {lastChecked(provider.fetchedAt)}
        </p>
        {signNote && (
          <p className="provider-note" role="status">
            {signNote}
          </p>
        )}
        {checking && (
          <p className="provider-note" role="status">
            Refreshing…
          </p>
        )}
        {refresh.status.state === 'failed' && (
          <p className="provider-note" role="alert">
            {refresh.status.message}
          </p>
        )}
        {unconfirmed && (
          <p className="tech-tone" data-tone={unconfirmed.tone} role="status">
            {unconfirmed.text}
          </p>
        )}
      </div>
      <div className="provider-actions">
        {canConnect && !signing && (
          <Button variant="glass" onClick={() => void sign.start()} disabled={!canAct}>
            Connect
          </Button>
        )}
        {canConnect && !showCommand && (
          <Button variant="link" onClick={() => setShowCommand(true)}>
            Sign in with a command
          </Button>
        )}
        {cli && connected && !!provider.models.length && (
          <Button variant="link" aria-expanded={showModels} onClick={() => setShowModels(!showModels)}>
            Models
          </Button>
        )}
        {!cli && signedOut && (
          <Button variant="glass" disabled={!canAct} onClick={() => onKey(provider)}>
            Add key
          </Button>
        )}
        {!cli && connected && provider.keySource === 'environment' && (
          <Button variant="link" onClick={() => onKey(provider)}>
            Details
          </Button>
        )}
        {!cli && connected && provider.keySource !== 'environment' && (
          <Button variant="link" disabled={!canAct} onClick={() => onKey(provider)}>
            Manage key
          </Button>
        )}
        {state === 'unreachable' ? (
          <Button variant="link" onClick={refreshThis} disabled={busy}>
            Retry
          </Button>
        ) : (
          <Button
            variant="link"
            className="icon-button"
            aria-label={`Refresh ${label}`}
            title={`Refresh ${label}`}
            onClick={refreshThis}
            disabled={busy}
          >
            <RefreshCw size={18} aria-hidden="true" />
          </Button>
        )}
      </div>
      {showCommand && command && (
        <div className="provider-command">
          <code>{command}</code>
          <Button onClick={() => void copy(command)}>
            <Copy size={17} aria-hidden="true" />
            Copy command
          </Button>
          {copyNote && <p className="provider-note">{copyNote}</p>}
        </div>
      )}
      {showModels && connected && (
        <div className="provider-models">
          {!!available.length && <p>Available: {available.map((model) => model.label).join(', ')}</p>}
          {unavailable.map((model) => (
            <p key={model.id}>{model.label}: Your current access doesn’t include this model.</p>
          ))}
        </div>
      )}
    </li>
  )
}
