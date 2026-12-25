import { useState } from 'react'
import { Button } from '../../components/ui/Button'
import { Dialog } from '../../components/ui/Dialog'
import { Input } from '../../components/ui/Input'
import { Notice } from '../../components/ui/Notice'
import { Card } from '../../components/ui/Card'
import { api } from '../client'
import { failure, type Address } from './DeviceList'

const signOutWarning = 'Changing or turning off the address signs out connected phones.'
const funnelWarning = 'Never use tailscale funnel. It makes Studio public on the internet.'

export function AddressPanel({ address, onChange }: { address: Address; onChange: () => void }) {
  if (!address.origin) {
    return <p>No private address yet. Phones need one to reach this computer from outside your Wi-Fi.</p>
  }
  const fromCommand = address.source === 'command'
  const otherPort = address.source === 'saved' && address.savedPort !== address.port
  return (
    <div className="device-stack">
      <p>
        <b>Private address</b>
        <br />
        <code>{address.origin}</code>
      </p>
      {fromCommand && (
        <small>Comes from the --origin option of the start command. Change it there.</small>
      )}
      {otherPort && (
        <Notice>
          The saved address points to port {address.savedPort}. This Studio uses port {address.port}.
        </Notice>
      )}
      {!fromCommand && (
        <Button variant="secondary" onClick={onChange}>
          Change address
        </Button>
      )}
    </div>
  )
}

export function AddressForm({ current, onSaved }: { current: string | null; onSaved: () => void }) {
  const [value, setValue] = useState(current ?? '')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  async function save(origin: string | null) {
    setBusy(true)
    setError('')
    try {
      await api('devices/address', 'PUT', { origin })
      onSaved()
    } catch (err) {
      setError(failure(err, 'Could not save the address. Nothing changed.'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <form
      className="device-stack"
      onSubmit={(event) => {
        event.preventDefault()
        void save(value.trim())
      }}
    >
      <Input
        label="Private https address"
        type="url"
        inputMode="url"
        value={value}
        placeholder="https://studio.example.com"
        help="Use the https address that Tailscale shows for this computer."
        error={error || undefined}
        disabled={busy}
        onChange={(event) => setValue(event.target.value)}
      />
      <div className="device-actions">
        <Button variant="primary" type="submit" loading={busy} disabled={!value.trim()}>
          Save address
        </Button>
        {current && (
          <Button variant="secondary" disabled={busy} onClick={() => void save(null)}>
            Turn off address
          </Button>
        )}
      </div>
    </form>
  )
}

export function SetupSteps({ port }: { port: number }) {
  const command = `sudo tailscale serve --bg ${port}`
  const [copied, setCopied] = useState(false)

  async function copy() {
    try {
      await navigator.clipboard.writeText(command)
      setCopied(true)
    } catch {
      setCopied(false)
    }
  }

  return (
    <ol className="device-steps">
      <li>Connect both devices to a private network, such as Tailscale.</li>
      <li>
        Run this command on this computer: <code>{command}</code>
        <Button variant="secondary" onClick={() => void copy()}>
          {copied ? 'Copied' : 'Copy command'}
        </Button>
      </li>
      <li>Paste the https address and save.</li>
      <li>
        <small>{funnelWarning}</small>
      </li>
    </ol>
  )
}

export function AddressDialog({
  address,
  onClose,
  onSaved,
}: {
  address: Address
  onClose: () => void
  onSaved: () => void
}) {
  return (
    <Dialog labelledBy="address-heading" onClose={onClose}>
      <Card className="device-dialog">
        <h2 id="address-heading">Private address</h2>
        <Notice>{signOutWarning}</Notice>
        <small>{funnelWarning}</small>
        <AddressForm current={address.origin} onSaved={onSaved} />
      </Card>
    </Dialog>
  )
}
