import { ListRow } from '../../components/ui/ListRow'
import { z } from 'zod'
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
  if (!devices.length) return <small>No phones connected.</small>
  return (
    <ul className="device-list">
      {sortDevices(devices).map((device) => {
        const label = device.local ? 'This computer' : 'Phone'
        const access = accessLabels[device.owner ? 'owner' : 'viewer']
        const detail = `${label} · ${device.id.slice(0, 6)} · ${access}`
        const ends = 'Ends ' + stamp(device.expires)
        if (device.current) {
          return (
            <li key={device.id} className="line">
              <span className="grow">
                {detail}
                <small>{ends}</small>
              </span>
            </li>
          )
        }
        return (
          <li key={device.id}>
            <ListRow
              chevron={false}
              description={ends}
              trailing={<small>Remove</small>}
              onClick={() => onRemove(device)}
            >
              {detail}
            </ListRow>
          </li>
        )
      })}
    </ul>
  )
}
