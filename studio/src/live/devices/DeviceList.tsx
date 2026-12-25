import { z } from 'zod'
import { Button } from '../../components/ui/Button'
import { api, ApiError } from '../client'
import { devicesSchema } from '../contract'
import { stamp } from '../summary'

export type Overview = z.infer<typeof devicesSchema>
export type Address = Overview['address']
export type Device = Overview['devices'][number]
export type Access = 'viewer' | 'owner'

export const accessLabels = { viewer: 'Viewer', owner: 'Owner' } as const

export async function loadOverview() {
  return devicesSchema.parse(await api('devices'))
}

export function failure(err: unknown, fallback: string) {
  return err instanceof ApiError && err.status < 500 ? err.message : fallback
}

function sortDevices(devices: Device[]) {
  return [...devices].sort(
    (a, b) => Number(b.current) - Number(a.current) || Number(b.local) - Number(a.local),
  )
}

export function DeviceList({
  devices,
  onRemove,
}: {
  devices: Device[]
  onRemove: (device: Device) => void
}) {
  const hasPhone = devices.some((device) => !device.local)
  return (
    <>
      <ul className="device-list">
        {sortDevices(devices).map((device) => {
          const label = device.local ? 'This computer' : 'Phone'
          const access = accessLabels[device.owner ? 'owner' : 'viewer']
          const short = device.id.slice(0, 6)
          const detail = `${label} · ${short} · ${access}`
          const ends = 'Ends ' + stamp(device.expires)
          const removable = !device.local && !device.current
          return (
            <li key={device.id} className="line">
              <span className="grow">
                {detail}
                <small>{ends}</small>
              </span>
              {removable && (
                <Button
                  variant="link"
                  aria-label={`Remove phone ${short}`}
                  onClick={() => onRemove(device)}
                >
                  Remove
                </Button>
              )}
            </li>
          )
        })}
      </ul>
      {!hasPhone && <small>No phones connected yet.</small>}
    </>
  )
}
