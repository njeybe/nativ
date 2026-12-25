import { useState } from 'react'
import { Notice } from '../components/ui/Notice'
import { Button } from '../components/ui/Button'
import { stamp } from './summary'
import type { Session } from './contract'

interface Props {
  session: Session
  offline: boolean
  forget: () => Promise<void>
  refresh: () => Promise<unknown>
  closePreferences?: () => void
}

export function SignInSettings({ session, offline, forget, refresh, closePreferences }: Props) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function signOut() {
    setBusy(true)
    setError('')
    try {
      await forget()
      await refresh()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Check your connection and try again.')
    } finally {
      setBusy(false)
    }
  }
  const { owner, expires } = session
  return (
    <div className="sign-in-card">
      {closePreferences && (
        <a className="button link" href="#page=Settings" onClick={closePreferences}>
          Open Settings
        </a>
      )}
      <small>Signed in until {stamp(expires)}.</small>
      {!owner && <p>Read-only. To make changes, run nativ studio in a terminal.</p>}
      {error && <Notice error>{error}</Notice>}
      <Button variant="secondary" disabled={offline || busy} onClick={() => void signOut()}>
        Sign out
      </Button>
    </div>
  )
}
