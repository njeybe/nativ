import { useState } from 'react'
import { MonitorSmartphone, WifiOff } from 'lucide-react'
import logo from '../wordmark.svg'
import { Card } from '../components/ui/Card'
import { Input } from '../components/ui/Input'
import { Button } from '../components/ui/Button'
import { Skeleton } from '../components/ui/Skeleton'
import { ApiError } from './client'
import type { useMonitor } from './useMonitor'

export function Connect({ monitor }: { monitor: ReturnType<typeof useMonitor> }) {
  const { status, pair, refresh } = monitor
  const [code, setCode] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const offline = status === 'offline'
  return (
    <main className="theme connect">
      <div>
        <img src={logo} alt="nativ" />
        <Card>
          {status === 'checking' ? (
            <Skeleton label="Checking connection" />
          ) : offline ? (
            <>
              <WifiOff size={30} />
              <h1>Host unavailable</h1>
              <p>
                No saved project on this device. Check that Core and the Studio host are running and your
                private connection is active.
              </p>
              <Button variant="secondary" onClick={() => void refresh()}>
                Try again
              </Button>
            </>
          ) : (
            <form
              onSubmit={async (e) => {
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
                  setError(
                    err instanceof ApiError ? err.message : 'Could not reach your host. Try again.',
                  )
                } finally {
                  setBusy(false)
                }
              }}
            >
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
          )}
        </Card>
      </div>
    </main>
  )
}
