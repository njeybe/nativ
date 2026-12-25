import { useState } from 'react'
import { X } from 'lucide-react'
import { Button } from '../../components/ui/Button'
import { Dialog } from '../../components/ui/Dialog'
import { IconButton } from '../../components/ui/IconButton'
import { Input } from '../../components/ui/Input'
import { Notice } from '../../components/ui/Notice'
import { Card } from '../../components/ui/Card'
import { api } from '../client'
import { failure, type Address } from './DeviceList'

const signOutWarning = 'Changing or turning off the address signs out connected phones.'
const funnelWarning = 'Never use tailscale funnel. It makes Studio public on the internet.'

export function AddressPanel({
  address,
  onChange,
  onSaved,
}: {
  address: Address
  onChange: () => void
  onSaved: () => void
}) {
  if (!address.origin) {
    return (
      <p>No private address yet. A phone needs one to reach this computer, also on the same Wi-Fi.</p>
    )
  }
  if (!address.active) return <AddressOff address={address} onSaved={onSaved} />
  const fromCommand = address.source === 'command'
  return (
    <div className="device-stack">
      <p>
        <code>{address.origin}</code>
      </p>
      {fromCommand && (
        <small>Comes from the --origin option of the start command. Change it there.</small>
      )}
      {!fromCommand && (
        <Button variant="secondary" onClick={onChange}>
          Change address
        </Button>
      )}
    </div>
  )
}

function AddressOff({ address, onSaved }: { address: Address; onSaved: () => void }) {
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const moved = address.savedPort !== address.port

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
    <div className="device-stack">
      <Notice>Phone access is off.</Notice>
      {moved && (
        <>
          <p>
            The address points to port {address.savedPort}, but this Studio uses port {address.port}.
          </p>
          <small>
            Run this command on this computer first: <code>sudo tailscale serve --bg {address.port}</code>
          </small>
          <Button
            variant="primary"
            loading={busy}
            disabled={busy}
            onClick={() => void save(address.origin)}
          >
            Use on this port
          </Button>
        </>
      )}
      <Button variant="secondary" disabled={busy} onClick={() => void save(null)}>
        Turn off address
      </Button>
      {error && <Notice error>{error}</Notice>}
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
    <>
      <ol className="device-steps">
        <li>Connect both devices to a private network, such as Tailscale.</li>
        <li>
          Run this command on this computer:
          <div className="command-box">
            <code>{command}</code>
            <Button variant="secondary" className="command-copy" onClick={() => void copy()}>
              {copied ? 'Copied' : 'Copy'}
            </Button>
          </div>
        </li>
        <li>Paste the https address and save.</li>
      </ol>
      <small>{funnelWarning}</small>
    </>
  )
}

export function DialogHeading({
  id,
  title,
  onClose,
}: {
  id: string
  title: string
  onClose: () => void
}) {
  return (
    <div className="dialog-heading">
      <h2 id={id}>{title}</h2>
      <IconButton label="Close" onClick={onClose}>
        <X size={17} />
      </IconButton>
    </div>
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
    <Dialog labelledBy="address-heading" className="device-modal" onClose={onClose}>
      <Card className="device-dialog">
        <DialogHeading id="address-heading" title="Private address" onClose={onClose} />
        <Notice>{signOutWarning}</Notice>
        <small>{funnelWarning}</small>
        <AddressForm current={address.origin} onSaved={onSaved} />
      </Card>
    </Dialog>
  )
}
