import { randomBytes, timingSafeEqual } from 'node:crypto'
import { HostError } from './core.ts'

export interface Session {
  id: string
  // Set when the sign-in link came from a start that carries Core owner access.
  ownerCookie?: string
}

const linkLifetime = 5 * 60 * 1000
export const linkMessage =
  'This link was already used or is too old. In the terminal where nativ studio runs, press Enter.'

// A session lasts until the host stops, so it is kept in memory only.
export class Sessions {
  private sessions = new Map<string, Session>()
  private link?: { token: string; expires: number; ownerCookie?: string }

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
    return this.createSession(pending.ownerCookie)
  }

  private createSession(ownerCookie?: string) {
    const key = randomBytes(32).toString('hex')
    const session: Session = { id: randomBytes(5).toString('hex'), ownerCookie }
    this.sessions.set(key, session)
    return key
  }

  lookup(key: string) {
    return this.sessions.get(key)
  }

  clear() {
    this.link = undefined
    for (const session of this.sessions.values()) session.ownerCookie = undefined
    this.sessions.clear()
  }
}
