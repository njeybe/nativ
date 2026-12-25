import { useState, type FormEvent } from 'react'
import { MonitorSmartphone, RefreshCw, ServerCrash, WifiOff } from 'lucide-react'
import logo from '../wordmark.svg'
import { Card } from '../components/ui/Card'
import { Input } from '../components/ui/Input'
import { Button } from '../components/ui/Button'
import { Skeleton } from '../components/ui/Skeleton'
import { ApiError } from './client'
import { headlines } from './ConnectionNotice'
import type { Invite, useMonitor } from './useMonitor'

type Monitor = ReturnType<typeof useMonitor>

const inviteCopy = {
  viewer: {
    title: 'Connect this phone as a viewer?',
    detail: 'Can follow the project. Cannot change anything.',
  },
  owner: {
    title: 'Connect this phone as an owner?',
    detail: 'Can also approve requests, control the plan and change models.',
  },
}

function pairError(err: unknown) {
  return err instanceof ApiError ? err.message : 'Could not reach your host. Try again.'
}

// Keep the worker registered so push alerts survive; clear the caches and fetch the current shell.
async function reloadShell() {
  const registration = await navigator.serviceWorker?.getRegistration()
  const names = await caches.keys()
  await Promise.all(names.map((name) => caches.delete(name)))
  await registration?.update()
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
  if (monitor.invite) return <InviteForm monitor={monitor} invite={monitor.invite} />
  return <PairForm monitor={monitor} />
}

function InviteForm({ monitor, invite }: { monitor: Monitor; invite: Invite }) {
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const copy = inviteCopy[invite.access]
  async function connect() {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      await monitor.pair(invite.code, invite.access)
    } catch (err) {
      setError(pairError(err))
    } finally {
      setBusy(false)
    }
  }
  return (
    <>
      <MonitorSmartphone size={32} />
      <h1>{copy.title}</h1>
      <p>{copy.detail}</p>
      {error && <p role="alert">{error}</p>}
      <Button variant="primary" loading={busy} onClick={() => void connect()}>
        Connect
      </Button>
      <Button variant="secondary" disabled={busy} onClick={monitor.dismissInvite}>
        Cancel
      </Button>
    </>
  )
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
      setError(pairError(err))
    } finally {
      setBusy(false)
    }
  }
  return (
    <form onSubmit={(e) => void submit(e)}>
      <MonitorSmartphone size={32} />
      <h1>Pair this device</h1>
      <p>
        On your computer, open Studio, then Settings, Devices, Connect a phone. Enter the 8
        digits here.
      </p>
      <p>
        On the computer itself: type <b>open</b> in the terminal where nativ studio runs, for a
        new sign-in link.
      </p>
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
