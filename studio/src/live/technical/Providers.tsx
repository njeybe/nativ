import { useCallback, useEffect, useState } from 'react'
import { Eye, Key, RefreshCw, Terminal, type LucideIcon } from 'lucide-react'
import { Button } from '../../components/ui/Button'
import { Card } from '../../components/ui/Card'
import { EmptyState } from '../../components/ui/EmptyState'
import { useJob } from '../useJob'
import { KeyPanel } from './KeyPanel'
import { unconfirmedOf } from './job-texts'
import { ProviderRow, providersOf, type ProviderInfo } from './ProviderRow'

interface Props {
  owner: boolean
  offline: boolean
}

// Providers that use an API key end in -api; the rest are command-line tools.
const isApi = (provider: ProviderInfo) => provider.id.endsWith('-api')

// The count and the providers that did not respond, in the guide's words.
function summary(list: ProviderInfo[]) {
  const failed = list.filter((provider) => provider.state === 'unreachable')
  const checked = list.length - failed.length
  const names = failed.map((provider) => `${provider.label} didn’t respond.`)
  return [`${checked} of ${list.length} providers checked.`, ...names].join(' ')
}

function ProviderGroup({
  title,
  icon: Icon,
  providers,
  canAct,
  onChecked,
  onKey,
}: {
  title: string
  icon: LucideIcon
  providers: ProviderInfo[]
  canAct: boolean
  onChecked: (list: ProviderInfo[]) => void
  onKey: (provider: ProviderInfo) => void
}) {
  return (
    <Card className="providers-group">
      <h3>
        <Icon size={22} aria-hidden="true" />
        {title}
      </h3>
      <ul className="providers-list">
        {providers.map((provider) => (
          <ProviderRow
            key={provider.id}
            provider={provider}
            canAct={canAct}
            onChecked={onChecked}
            onKey={onKey}
          />
        ))}
      </ul>
    </Card>
  )
}

// Settings → Technical → Providers and keys: each provider's state, reason and next step.
export function Providers({ owner, offline }: Props) {
  const all = useJob('refresh', 'all')
  const [checked, setChecked] = useState<Record<string, ProviderInfo>>({})
  // The last finished list stays on screen while a refresh runs, so an open key sheet keeps its result.
  const [shown, setShown] = useState<ProviderInfo[]>()
  const [keyFor, setKeyFor] = useState<string>()
  const canAct = owner && !offline
  const checking = all.status.state === 'starting' || all.status.state === 'running'
  const unconfirmed = unconfirmedOf(all.status.state)
  const finished = shown
  const list = (finished ?? []).map((provider) => checked[provider.id] ?? provider)
  const commandLine = list.filter((provider) => !isApi(provider))
  const apiKeys = list.filter(isApi)
  const connected = list.some((provider) => provider.state === 'connected')
  const keyProvider = list.find((provider) => provider.id === keyFor)

  // Opening the page checks every provider once, when the owner is signed in and online.
  useEffect(() => {
    if (canAct) void all.start('providers/refresh', {})
  }, [canAct])

  // A finished refresh of all providers replaces any single-provider result kept before.
  useEffect(() => {
    if (all.status.state !== 'done') return
    setShown(providersOf(all.status.result))
    setChecked({})
  }, [all.status])

  const onChecked = useCallback((updated: ProviderInfo[]) => {
    setChecked((previous) => {
      const next = { ...previous }
      for (const provider of updated) next[provider.id] = provider
      return next
    })
  }, [])

  function refreshAll() {
    void all.start('providers/refresh', {})
  }

  return (
    <section className="providers">
      <div className="providers-intro">
        <p>Connections on this computer</p>
        <Button variant="glass" onClick={refreshAll} disabled={!canAct || checking}>
          <RefreshCw size={18} aria-hidden="true" />
          {checking ? 'Refreshing…' : 'Refresh all'}
        </Button>
      </div>
      {!owner && (
        <p className="providers-notice" role="status">
          <Eye size={18} aria-hidden="true" />
          Read-only. To change providers, run nativ studio in a terminal.
        </p>
      )}
      {all.status.state === 'done' && list.length > 0 && <p role="status">{summary(list)}</p>}
      {all.status.state === 'failed' && <p role="alert">{all.status.message}</p>}
      {unconfirmed && (
        <p className="tech-tone" data-tone={unconfirmed.tone} role="status">
          {unconfirmed.text}
        </p>
      )}
      {all.status.state === 'done' && list.length > 0 && !connected && (
        <p>Choose a provider to connect your first model.</p>
      )}
      {all.status.state === 'done' && !list.length && <EmptyState title="No providers found" />}
      {!finished && !checking && !unconfirmed && all.status.state !== 'failed' && (
        <p>Check the providers to see what is connected.</p>
      )}
      {checking && !finished && <p role="status">Checking the providers…</p>}
      {finished && (
        <div className="providers-grid">
          <ProviderGroup
            title="Command line"
            icon={Terminal}
            providers={commandLine}
            canAct={canAct}
            onChecked={onChecked}
            onKey={(provider) => setKeyFor(provider.id)}
          />
          <ProviderGroup
            title="API keys"
            icon={Key}
            providers={apiKeys}
            canAct={canAct}
            onChecked={onChecked}
            onKey={(provider) => setKeyFor(provider.id)}
          />
        </div>
      )}
      {keyProvider && (
        <KeyPanel provider={keyProvider} onClose={() => setKeyFor(undefined)} onChanged={refreshAll} />
      )}
    </section>
  )
}
