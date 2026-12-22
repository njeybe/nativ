import { useState, type FormEvent } from 'react'
import { MonitorSmartphone, RefreshCw, ServerCrash, WifiOff } from 'lucide-react'
import logo from '../wordmark.svg'
import { Card } from '../components/ui/Card'
import { Input } from '../components/ui/Input'
import { Button } from '../components/ui/Button'
import { Skeleton } from '../components/ui/Skeleton'
import { ApiError } from './client'
import { headlines } from './ConnectionNotice'
import type { useMonitor } from './useMonitor'

type Monitor = ReturnType<typeof useMonitor>

// Clear the old shell and its worker so the reload fetches the current one from the host.
async function reloadShell() {
  const registrations = (await navigator.serviceWorker?.getRegistrations()) ?? []
  await Promise.all(registrations.map((registration) => registration.unregister()))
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
      <p>This browser is using an older version. Reload to use the version on the host.</p>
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
      <p>On the host, restart nativ studio with the version of nativ that runs Core.</p>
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
        No saved project on this device. Changes are paused.
        {cause === 'host' && ' Check your connection to the host.'}
      </p>
      <Button variant="secondary" onClick={() => void monitor.refresh()}>
        Try again
      </Button>
    </>
  )
}

function Body({ monitor }: { monitor: Monitor }) {
  const { status, cause } = monitor
  if (cause === 'browser-outdated') return <ReloadCard />
  if (cause === 'core-incompatible') return <IncompatibleCard />
  if (status === 'checking') return <Skeleton label="Checking connection" />
  if (status === 'offline') return <OfflineCard monitor={monitor} />
  return <PairForm monitor={monitor} />
}

function PairForm({ monitor }: { monitor: Monitor }) {
  const { pair } = monitor
  const [code, setCode] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  async function submit(e: FormEvent) {
    e.preventDefault()
    if (busy) return
    if (!/^\d{8}$/.test(code)) {
      setError('Enter the eight digits shown on the host.')
      return
    }
    setBusy(true)
    setError('')
    try {
      await pair(code)
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not reach your host. Try again.')
    } finally {
      setBusy(false)
    }
  }
  return (
    <form onSubmit={(e) => void submit(e)}>
      <MonitorSmartphone size={32} />
      <h1>Pair this device</h1>
      <p>
        On your computer, type <b>pair</b> in the Studio terminal for a viewer code. Use{' '}
        <b>owner</b> to change future models.
      </p>
      <p>On the computer itself, type <b>open</b> in the Studio terminal for a new sign-in link.</p>
      <Input
        label="One-time code"
        inputMode="numeric"
        autoComplete="one-time-code"
        autoCapitalize="none"
        placeholder="8 digits"
        value={code}
        onChange={(e) => {
          setCode(e.target.value.replace(/\s/g, ''))
          setError('')
        }}
        error={error}
        help="The code expires in two minutes."
      />
      <Button variant="primary" loading={busy} type="submit">
        Connect to host
      </Button>
      <small>
        Pair only on a trusted device. Studio saves a limited offline copy until this session
        expires.
      </small>
    </form>
  )
}

export function Connect({ monitor }: { monitor: Monitor }) {
  return (
    <main className="theme connect">
      <div>
        <img src={logo} alt="nativ" />
        <Card>
          <Body monitor={monitor} />
        </Card>
      </div>
    </main>
  )
}
