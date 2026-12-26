import { useCallback, useEffect, useState } from 'react'
import { Eye, Key, RefreshCw, Terminal, type LucideIcon } from 'lucide-react'
import { Button } from '../../components/ui/Button'
import { Card } from '../../components/ui/Card'
import { EmptyState } from '../../components/ui/EmptyState'
import { useJob } from '../useJob'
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
}: {
  title: string
  icon: LucideIcon
  providers: ProviderInfo[]
  canAct: boolean
  onChecked: (list: ProviderInfo[]) => void
}) {
  return (
    <Card className="providers-group">
      <h3>
        <Icon size={22} aria-hidden="true" />
        {title}
      </h3>
      <ul className="providers-list">
        {providers.map((provider) => (
          <ProviderRow key={provider.id} provider={provider} canAct={canAct} onChecked={onChecked} />
        ))}
      </ul>
    </Card>
  )
}

// Settings → Technical → Providers and keys: each provider's state, reason and next step.
export function Providers({ owner, offline }: Props) {
  const all = useJob('refresh', 'all')
  const [checked, setChecked] = useState<Record<string, ProviderInfo>>({})
  const canAct = owner && !offline
  const checking = all.status.state === 'starting' || all.status.state === 'running'
  const finished = all.status.state === 'done' ? providersOf(all.status.result) : undefined
  const list = (finished ?? []).map((provider) => checked[provider.id] ?? provider)
  const commandLine = list.filter((provider) => !isApi(provider))
  const apiKeys = list.filter(isApi)
  const connected = list.some((provider) => provider.state === 'connected')

  useEffect(() => {
    // A finished refresh of all providers replaces any single-provider result kept before.
    if (all.status.state === 'done') setChecked({})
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
      {all.status.state === 'lost' && (
        <p role="alert">Reply lost. Check the latest state before trying again.</p>
      )}
      {all.status.state === 'done' && list.length > 0 && !connected && (
        <p>Choose a provider to connect your first model.</p>
      )}
      {all.status.state === 'done' && !list.length && <EmptyState title="No providers found" />}
      {!finished && !checking && all.status.state !== 'failed' && (
        <p>Check the providers to see what is connected.</p>
      )}
      {checking && !finished && <p role="status">Checking providers…</p>}
      {finished && (
        <div className="providers-grid">
          <ProviderGroup
            title="Command line"
            icon={Terminal}
            providers={commandLine}
            canAct={canAct}
            onChecked={onChecked}
          />
          <ProviderGroup
            title="API keys"
            icon={Key}
            providers={apiKeys}
            canAct={canAct}
            onChecked={onChecked}
          />
        </div>
      )}
    </section>
  )
}
