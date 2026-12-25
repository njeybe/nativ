import { useState } from 'react'
import { LogIn, RefreshCw, ServerCrash, WifiOff } from 'lucide-react'
import logo from '../wordmark.svg'
import { Card } from '../components/ui/Card'
import { Button } from '../components/ui/Button'
import { Skeleton } from '../components/ui/Skeleton'
import { useAppearance } from '../components/settings/useAppearance'
import { headlines } from './ConnectionNotice'
import type { useMonitor } from './useMonitor'

type Monitor = ReturnType<typeof useMonitor>

// Clears the caches so the reload fetches the current shell.
async function reloadShell() {
  const names = await caches.keys()
  await Promise.all(names.map((name) => caches.delete(name)))
  location.reload()
}

function ReloadCard() {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function reload() {
    if (busy) return
    setBusy(true)
    try {
      await reloadShell()
    } catch {
      setBusy(false)
      setError('Could not reload. Close Studio and open it again.')
    }
  }
  return (
    <>
      <RefreshCw size={30} />
      <h1>Studio has been updated.</h1>
      <p>This browser is using an older version. Reload to use the version on this computer.</p>
      {error && <p role="alert">{error}</p>}
      <Button variant="primary" loading={busy} onClick={() => void reload()}>
        Reload Studio
      </Button>
    </>
  )
}

function IncompatibleCard() {
  return (
    <>
      <ServerCrash size={30} />
      <h1>Core changed while Studio was open.</h1>
      <p>This version of Studio can’t work with the new Core. Changes are paused.</p>
      <p>On this computer, restart nativ studio with the version of nativ that runs Core.</p>
    </>
  )
}

function OfflineCard({ monitor }: { monitor: Monitor }) {
  const cause = monitor.cause === 'core' || monitor.cause === 'unknown' ? monitor.cause : 'host'
  return (
    <>
      <WifiOff size={30} />
      <h1>{headlines[cause]}</h1>
      <p>
        No saved project in this browser. Changes are paused.
        {cause === 'host' && ' Check your connection to Studio.'}
      </p>
      <Button variant="secondary" onClick={() => void monitor.refresh()}>
        Try again
      </Button>
    </>
  )
}

function SignInCard() {
  return (
    <>
      <LogIn size={32} />
      <h1>Sign in on this computer</h1>
      <p>You need to sign in after Studio restarts, or after 12 hours.</p>
      <p>
        In the terminal where nativ studio runs, type <code>open</code> and press Enter. Your
        browser opens, signed in.
      </p>
    </>
  )
}

function Body({ monitor }: { monitor: Monitor }) {
  const { status, cause } = monitor
  if (cause === 'browser-outdated') return <ReloadCard />
  if (cause === 'core-incompatible') return <IncompatibleCard />
  if (status === 'checking') return <Skeleton label="Checking connection" />
  if (status === 'offline') return <OfflineCard monitor={monitor} />
  return <SignInCard />
}

export function Connect({ monitor }: { monitor: Monitor }) {
  const { dark, solid } = useAppearance(false)
  const scheme = [
    'theme connect',
    dark ? 'dark' : 'light',
    solid ? 'solid' : '',
  ].join(' ')
  return (
    <main className={scheme}>
      <div>
        <img src={logo} alt="nativ" />
        <Card>
          <Body monitor={monitor} />
        </Card>
      </div>
    </main>
  )
}
