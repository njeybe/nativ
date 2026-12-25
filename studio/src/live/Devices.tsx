import { useEffect, useState } from 'react'
import { Button } from '../components/ui/Button'
import { Card } from '../components/ui/Card'
import { Dialog } from '../components/ui/Dialog'
import { Notice } from '../components/ui/Notice'
import { Skeleton } from '../components/ui/Skeleton'
import { api } from './client'
import type { Session } from './contract'
import { AddressDialog, AddressPanel, DialogHeading } from './devices/AddressSetup'
import { ConnectDialog } from './devices/ConnectPhone'
import { DeviceList, failure, loadOverview, type Device, type Overview } from './devices/DeviceList'

export function Devices({ session, offline }: { session: Session; offline: boolean }) {
  const manageable = session.local && session.owner && !offline
  const [overview, setOverview] = useState<Overview>()
  const [error, setError] = useState('')
  const [reloads, setReloads] = useState(0)
  const [dialog, setDialog] = useState<'connect' | 'address'>()
  const [removing, setRemoving] = useState<Device>()
  const [message, setMessage] = useState('')

  useEffect(() => {
    if (!manageable) return
    let active = true
    setError('')
    loadOverview()
      .then((data) => {
        if (active) setOverview(data)
      })
      .catch(() => {
        if (active) setError('Could not load devices.')
      })
    return () => {
      active = false
    }
  }, [manageable, reloads])

  const reload = () => setReloads(reloads + 1)

  if (!manageable) {
    return (
      <section aria-labelledby="devices-heading">
        <h2 id="devices-heading">Devices</h2>
        <p>Devices are managed on the computer that runs nativ.</p>
      </section>
    )
  }

  function closeConnect() {
    setDialog(undefined)
    api('devices/cancel', 'POST', {}).catch(() => {
      setMessage('Could not cancel the code. It ends on its own in two minutes.')
    })
  }

  return (
    <section aria-labelledby="devices-heading">
      <h2 id="devices-heading">Devices</h2>
      <p>Connect a phone, see who can use it and remove it. Only this computer manages devices.</p>
      {message && <Notice onDismiss={() => setMessage('')}>{message}</Notice>}
      {error && (
        <Notice error>
          {error}
          <Button variant="link" onClick={reload}>
            Retry
          </Button>
        </Notice>
      )}
      {!overview && !error && <Skeleton label="Loading devices" rows={4} />}
      {overview && (
        <div className="monitor-grid">
          <Card>
            <div className="device-heading">
              <h3>Connected devices</h3>
              <Button variant="primary" onClick={() => setDialog('connect')}>
                Connect a phone
              </Button>
            </div>
            <DeviceList devices={overview.devices} onRemove={setRemoving} />
          </Card>
          <Card>
            <h3>Private address</h3>
            <AddressPanel
              address={overview.address}
              onChange={() => setDialog('address')}
              onSaved={reload}
            />
          </Card>
        </div>
      )}
      {dialog === 'connect' && overview && (
        <ConnectDialog
          address={overview.address}
          known={overview.devices.map((device) => device.id)}
          onClose={closeConnect}
          onAddressSaved={reload}
          onConnected={() => {
            setDialog(undefined)
            setMessage('Phone connected.')
            reload()
          }}
        />
      )}
      {dialog === 'address' && overview && (
        <AddressDialog
          address={overview.address}
          onClose={() => setDialog(undefined)}
          onSaved={() => {
            setDialog(undefined)
            setMessage('Private address saved.')
            reload()
          }}
        />
      )}
      {removing && (
        <RemoveDialog
          device={removing}
          onClose={() => setRemoving(undefined)}
          onRemoved={() => {
            setRemoving(undefined)
            setMessage('Phone removed.')
            reload()
          }}
        />
      )}
    </section>
  )
}

function RemoveDialog({
  device,
  onClose,
  onRemoved,
}: {
  device: Device
  onClose: () => void
  onRemoved: () => void
}) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function remove() {
    setBusy(true)
    setError('')
    try {
      await api('devices/remove', 'POST', { id: device.id })
      onRemoved()
    } catch (err) {
      setError(failure(err, 'Could not remove the phone. Check the connection and try again.'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog labelledBy="remove-heading" className="device-modal" onClose={onClose}>
      <Card className="device-dialog">
        <DialogHeading id="remove-heading" title="Remove this phone?" onClose={onClose} />
        <p>The phone is signed out and must pair again to reconnect.</p>
        {error && <Notice error>{error}</Notice>}
        <div className="device-actions">
          <Button variant="link" disabled={busy} onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" loading={busy} onClick={() => void remove()}>
            Remove phone
          </Button>
        </div>
      </Card>
    </Dialog>
  )
}
