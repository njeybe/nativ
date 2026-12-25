import { useEffect, useState } from 'react'
import { z } from 'zod'
import { Button } from '../../components/ui/Button'
import { Dialog } from '../../components/ui/Dialog'
import { Notice } from '../../components/ui/Notice'
import { Card } from '../../components/ui/Card'
import { api } from '../client'
import { codeReplySchema } from '../contract'
import { AddressForm, DialogHeading, SetupSteps } from './AddressSetup'
import { DeviceQr } from './DeviceQr'
import { accessLabels, failure, loadOverview, type Access, type Address } from './DeviceList'

type Code = z.infer<typeof codeReplySchema>

const accessDetails = {
  viewer: 'Can follow the project. Cannot change anything.',
  owner: 'Can also approve requests, control the plan and change models.',
}

function remaining(expires: number, now: number) {
  const seconds = Math.max(0, Math.ceil((expires - now) / 1000))
  return Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0')
}

function AccessChoice({ access, onChange }: { access: Access; onChange: (next: Access) => void }) {
  return (
    <fieldset className="access-choice">
      <legend>Access</legend>
      {(['viewer', 'owner'] as const).map((option) => (
        <Button
          key={option}
          className="access-option"
          aria-pressed={access === option}
          onClick={() => onChange(option)}
        >
          <b>{accessLabels[option]}</b>
          <small>{accessDetails[option]}</small>
        </Button>
      ))}
    </fieldset>
  )
}

function PairingCode({
  code,
  access,
  active,
  onNew,
}: {
  code: Code
  access: Access
  active: boolean
  onNew: () => void
}) {
  const [now, setNow] = useState(Date.now())
  const left = remaining(code.expires, now)
  const ended = code.expires <= now
  const digits = code.code.slice(0, 4) + ' ' + code.code.slice(4)

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [])

  if (ended) {
    return (
      <div className="device-stack">
        <Notice error>This code has ended.</Notice>
        <Button variant="primary" onClick={onNew}>
          New code
        </Button>
      </div>
    )
  }
  return (
    <div className="pairing">
      {code.link && (
        <DeviceQr
          link={code.link}
          label={`QR code for ${accessLabels[access]} access. Or enter code ${digits}.`}
        />
      )}
      <p className="device-digits" aria-label={`Code ${digits}`}>
        {digits}
      </p>
      <div className="pairing-timer">
        <small>Code ends in {left}.</small>
        <Button variant="link" onClick={onNew}>
          New code
        </Button>
      </div>
      <ul className="pairing-hints">
        <li>Scan with the phone camera.</li>
        <li>Using the installed Studio app? Open it and enter the code.</li>
        {active && <li>On the phone, turn on the private network first.</li>}
      </ul>
    </div>
  )
}

export function ConnectDialog({
  address,
  known,
  onClose,
  onAddressSaved,
  onConnected,
}: {
  address: Address
  known: string[]
  onClose: () => void
  onAddressSaved: () => void
  onConnected: () => void
}) {
  const [step, setStep] = useState<'setup' | 'access' | 'code'>(
    address.origin && address.active ? 'access' : 'setup',
  )
  const [access, setAccess] = useState<Access>('viewer')
  const [code, setCode] = useState<Code>()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (step !== 'code') return
    const timer = setInterval(() => void checkForPhone(), 2000)
    return () => clearInterval(timer)
    // Only the code step polls; `known` is the list from when the dialog opened.
  }, [step])

  async function checkForPhone() {
    try {
      const overview = await loadOverview()
      const phoneJoined = overview.devices.some(
        (device) => !device.local && !known.includes(device.id),
      )
      if (phoneJoined) onConnected()
    } catch {
      // A missed check runs again on the next tick.
    }
  }

  async function requestCode() {
    setBusy(true)
    setError('')
    try {
      setCode(codeReplySchema.parse(await api('devices/code', 'POST', { access })))
      setStep('code')
    } catch (err) {
      setError(failure(err, 'Could not create a code. Try again.'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog labelledBy="connect-heading" className="device-modal" onClose={onClose}>
      <Card className="device-dialog">
        <DialogHeading id="connect-heading" title="Connect a phone" onClose={onClose} />
        {step === 'setup' && (
          <>
            <SetupSteps port={address.port} />
            <AddressForm
              current={address.origin}
              onSaved={() => {
                setStep('access')
                onAddressSaved()
              }}
            />
          </>
        )}
        {step === 'access' && (
          <>
            <AccessChoice access={access} onChange={setAccess} />
            <Button variant="primary" loading={busy} onClick={() => void requestCode()}>
              Show code
            </Button>
          </>
        )}
        {step === 'code' && code && (
          <PairingCode
            code={code}
            access={access}
            active={address.active}
            onNew={() => void requestCode()}
          />
        )}
        {error && <Notice error>{error}</Notice>}
      </Card>
    </Dialog>
  )
}
