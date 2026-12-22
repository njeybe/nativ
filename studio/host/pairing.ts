import { randomBytes, randomInt, timingSafeEqual } from 'node:crypto'
import type { PushSubscription } from 'web-push'
import { HostError } from './core.ts'

export interface Device {
  id: string
  expires: number
  ownerCookie?: string
  subscription?: PushSubscription
  seen?: Set<string>
}

const lifetime = 12 * 60 * 60 * 1000
const linkLifetime = 5 * 60 * 1000
export const linkMessage =
  'This link has expired or was already used. Type open in the Studio terminal for a new one.'

export class Pairing {
  private devices = new Map<string, Device>()
  private challenge?: { code: string; expires: number; attempts: number; ownerCookie?: string }
  private link?: { token: string; expires: number; ownerCookie?: string }

  issue(ownerCookie?: string) {
    const code = randomInt(100000000).toString().padStart(8, '0')
    this.challenge = { code, ownerCookie, expires: Date.now() + 120000, attempts: 5 }
    return code
  }

  accept(code: string) {
    const pending = this.challenge
    if (!pending || pending.expires <= Date.now()) {
      this.challenge = undefined
      throw new HostError(401, 'Request a new code from the host.')
    }
    if (--pending.attempts === 0) this.challenge = undefined
    if (!/^\d{8}$/.test(code) || !timingSafeEqual(Buffer.from(code), Buffer.from(pending.code)))
      throw new HostError(401, 'The code did not match. Check the host.')
    this.challenge = undefined
    return this.createDevice(pending.ownerCookie)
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
    return this.createDevice(pending.ownerCookie)
  }

  private createDevice(ownerCookie?: string) {
    const session = randomBytes(32).toString('hex')
    const device: Device = {
      id: randomBytes(5).toString('hex'),
      expires: Date.now() + lifetime,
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
