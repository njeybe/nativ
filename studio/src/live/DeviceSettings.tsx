import { useState } from 'react'
import { Notice } from '../components/ui/Notice'
import { Switch } from '../components/ui/Switch'
import { Button } from '../components/ui/Button'
import { canNotify, setNotifications } from './push'
import { stamp } from './summary'
import type { Session } from './contract'

interface Props {
  session: Session
  offline: boolean
  forget: () => Promise<void>
  refresh: () => Promise<unknown>
  closePreferences?: () => void
}
export function DeviceSettings({ session, offline, forget, refresh, closePreferences }: Props) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function change(action: () => Promise<unknown>) {
    setBusy(true)
    setError('')
    try {
      await action()
      await refresh()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Check your connection and try again.')
    } finally {
      setBusy(false)
    }
  }
  const { pushKey, owner, device, expires, subscribed } = session
  return (
    <div className="device">
      {closePreferences && (
        <a className="button link" href="#page=Settings" onClick={closePreferences}>
          Open Settings
        </a>
      )}
      <p>
        <b>{owner ? 'Owner' : 'Viewer'}</b> · {device}
      </p>
      <small>Paired until {stamp(expires)}. Revoke this device on the host at any time.</small>
      {owner && pushKey && canNotify && (
        <Switch
          label="Decision alerts"
          disabled={offline || busy}
          checked={subscribed}
          help="Only new owner requests. Project details stay off the lock screen."
          onChange={(checked) => void change(() => setNotifications(checked, pushKey))}
        />
      )}
      {!owner && <small>Decision alerts are available to owners.</small>}
      {owner && !offline && !pushKey && (
        <small>To offer alerts, start the Studio host with a Web Push contact.</small>
      )}
      {owner && pushKey && !canNotify && (
        <small>Notifications need a supported installed app or browser.</small>
      )}
      {error && <Notice error>{error}</Notice>}
      <Button variant="secondary" disabled={offline || busy} onClick={() => void change(forget)}>
        Unpair device
      </Button>
    </div>
  )
}
