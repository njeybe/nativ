import { useEffect, useRef, useState } from 'react'
import { Copy, RefreshCw } from 'lucide-react'
import { z } from 'zod'
import { Button } from '../../components/ui/Button'
import { useJob } from '../useJob'
import { signInCommand, type SignInStatus } from './sign-in-steps'
import { useSignIn } from './useSignIn'

export const providerSchema = z.object({
  id: z.string(),
  label: z.string(),
  state: z.string(),
  fetchedAt: z.string(),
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

// Words for each connection state; the reason names the next step in plain words.
export function describe(provider: ProviderInfo): Status {
  const { label, state } = provider
  const cli = !provider.id.endsWith('-api')
  if (state === 'connected') {
    const reason = cli ? `Signed in with ${label}.` : `Key is set for ${label}.`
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
    reason: 'The team has not written this in plain words yet.',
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
}

export function ProviderRow({ provider, canAct, onChecked }: Props) {
  const { id, label, state } = provider
  const refresh = useJob('refresh', id)
  const sign = useSignIn(id)
  const [showCommand, setShowCommand] = useState(false)
  const [copyNote, setCopyNote] = useState('')
  const titleRef = useRef<HTMLHeadingElement>(null)
  const info = describe(provider)
  const checking = refresh.status.state === 'starting' || refresh.status.state === 'running'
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

  const signNote = signText(sign.status, label)
  const cli = !id.endsWith('-api')
  const signedOut = state === 'signed-out' || state === 'expired'
  const canConnect = signedOut && !!command
  const hint = signedOut && cli && !command ? `Sign in through ${label}, then refresh here.` : undefined

  return (
    <li className="provider-row">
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
        {state === 'connected' && `${count} · `}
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
      <div className="provider-actions">
        {canConnect && sign.status.state !== 'running' && sign.status.state !== 'starting' && (
          <Button onClick={() => void sign.start()} disabled={!canAct}>
            Connect
          </Button>
        )}
        {canConnect && !showCommand && (
          <Button variant="link" onClick={() => setShowCommand(true)}>
            Sign in with a command
          </Button>
        )}
        <Button
          variant="link"
          onClick={() => void refresh.start('providers/refresh', { provider: id })}
          disabled={!canAct || checking}
        >
          <RefreshCw size={17} aria-hidden="true" />
          {state === 'unreachable' ? 'Retry' : `Refresh ${label}`}
        </Button>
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
      {state === 'connected' && !!provider.models.length && (
        <details className="provider-models">
          <summary>Models</summary>
          {!!available.length && <p>Available: {available.map((model) => model.label).join(', ')}</p>}
          {unavailable.map((model) => (
            <p key={model.id}>{model.label}: Your current access doesn’t include this model.</p>
          ))}
        </details>
      )}
    </li>
  )
}
