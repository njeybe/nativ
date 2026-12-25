import { randomBytes, randomInt, timingSafeEqual } from 'node:crypto'
import type { PushSubscription } from 'web-push'
import { HostError } from './core.ts'

export type Access = 'viewer' | 'owner'

export interface Device {
  id: string
  expires: number
  // Opened in this computer's own browser; only these sessions manage devices.
  local: boolean
  ownerCookie?: string
  subscription?: PushSubscription
  seen?: Set<string>
}

const lifetime = 12 * 60 * 60 * 1000
const linkLifetime = 5 * 60 * 1000
const codeLifetime = 120000
export const linkMessage =
  'This link has expired or was already used. Type open in the Studio terminal for a new one.'

export class Pairing {
  private devices = new Map<string, Device>()
  private challenge?: {
    code: string
    access: Access
    expires: number
    attempts: number
    ownerCookie?: string
  }
  private link?: { token: string; expires: number; ownerCookie?: string }

  issue(ownerCookie?: string) {
    return this.issueCode(ownerCookie).code
  }

  issueCode(ownerCookie?: string) {
    const code = randomInt(100000000).toString().padStart(8, '0')
    const access: Access = ownerCookie ? 'owner' : 'viewer'
    const expires = Date.now() + codeLifetime
    this.challenge = { code, access, ownerCookie, expires, attempts: 5 }
    return { code, access, expires }
  }

  accept(code: string, access?: Access) {
    const pending = this.challenge
    if (!pending || pending.expires <= Date.now()) {
      this.challenge = undefined
      throw new HostError(401, 'Request a new code from the host.')
    }
    if (--pending.attempts === 0) this.challenge = undefined
    const granted = !access || access === pending.access
    const valid =
      /^\d{8}$/.test(code) && timingSafeEqual(Buffer.from(code), Buffer.from(pending.code))
    if (!granted || !valid) throw new HostError(401, 'The code did not match. Check the host.')
    this.challenge = undefined
    return this.createDevice(false, pending.ownerCookie)
  }

  pending() {
    if (this.challenge && this.challenge.expires <= Date.now()) this.challenge = undefined
    const { challenge } = this
    if (!challenge) return null
    return { code: challenge.code, access: challenge.access, expires: challenge.expires }
  }

  cancel() {
    this.challenge = undefined
  }

  issueLink(ownerCookie?: string) {
    const token = randomBytes(32).toString('hex')
    this.link = { token, ownerCookie, expires: Date.now() + linkLifetime }
    return token
  }

  acceptLink(token: string) {
    const pending = this.link
    if (pending && pending.expires <= Date.now()) this.link = undefined
    if (!pending || !this.link || !/^[0-9a-f]{64}$/.test(token)) throw new HostError(401, linkMessage)
    if (!timingSafeEqual(Buffer.from(token), Buffer.from(pending.token)))
      throw new HostError(401, linkMessage)
    this.link = undefined
    return this.createDevice(true, pending.ownerCookie)
  }

  private createDevice(local: boolean, ownerCookie?: string) {
    const session = randomBytes(32).toString('hex')
    const device: Device = {
      id: randomBytes(5).toString('hex'),
      expires: Date.now() + lifetime,
      local,
      ownerCookie,
    }
    this.devices.set(session, device)
    return session
  }

  lookup(session: string) {
    const device = this.devices.get(session)
    if (!device) return
    if (device.expires <= Date.now()) {
      this.revoke(device.id)
      return undefined
    }
    return device
  }

  active() {
    if (this.challenge && this.challenge.expires <= Date.now()) this.challenge = undefined
    if (this.link && this.link.expires <= Date.now()) this.link = undefined
    const result: Device[] = []
    for (const session of this.devices.keys()) {
      const device = this.lookup(session)
      if (device) result.push(device)
    }
    return result
  }

  // A changed or cleared private address ends every session that did not start here.
  endRemote() {
    this.cancel()
    for (const device of this.active()) if (!device.local) this.revoke(device.id)
  }

  revoke(id: string) {
    if (id === 'all') {
      this.challenge = undefined
      this.link = undefined
    }
    for (const [key, value] of this.devices)
      if (id === 'all' || value.id === id) {
        value.subscription = undefined
        value.ownerCookie = undefined
        this.devices.delete(key)
      }
  }
}
