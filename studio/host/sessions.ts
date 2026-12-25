import { randomBytes, timingSafeEqual } from 'node:crypto'
import { HostError } from './core.ts'

export interface Session {
  id: string
  expires: number
  // Set when the sign-in link came from a start that carries Core owner access.
  ownerCookie?: string
}

const lifetime = 12 * 60 * 60 * 1000
const linkLifetime = 5 * 60 * 1000
export const linkMessage =
  'This link has expired or was already used. Type open in the Studio terminal for a new one.'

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
    const session: Session = {
      id: randomBytes(5).toString('hex'),
      expires: Date.now() + lifetime,
      ownerCookie,
    }
    this.sessions.set(key, session)
    return key
  }

  lookup(key: string) {
    const session = this.sessions.get(key)
    if (!session) return
    if (session.expires <= Date.now()) {
      this.revoke(session.id)
      return undefined
    }
    return session
  }

  revoke(id: string) {
    for (const [key, session] of this.sessions)
      if (session.id === id) {
        session.ownerCookie = undefined
        this.sessions.delete(key)
      }
  }

  clear() {
    this.link = undefined
    for (const session of this.sessions.values()) session.ownerCookie = undefined
    this.sessions.clear()
  }
}
