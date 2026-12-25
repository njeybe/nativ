import { randomBytes, timingSafeEqual } from 'node:crypto'
import { HostError } from './core.ts'

export interface Session {
  id: string
  // Set when the sign-in link came from a start that carries Core owner access.
  ownerCookie?: string
}

type Link = { token: string; ownerCookie?: string }

export const linkMessage =
  'This link is from an earlier start of Studio. Run nativ studio in your project folder.'

// A link and its sessions last until the host stops, so they are kept in memory only.
export class Sessions {
  private sessions = new Map<string, Session>()
  // Keyed by the owner grant ('' for a read-only start), so each start's link is made once.
  private links = new Map<string, Link>()

  issueLink(ownerCookie?: string) {
    const key = ownerCookie ?? ''
    const existing = this.links.get(key)
    if (existing) return existing.token
    const token = randomBytes(32).toString('hex')
    this.links.set(key, { token, ownerCookie })
    return token
  }

  hasLink(token: string) {
    return this.findLink(token) !== undefined
  }

  acceptLink(token: string) {
    const link = this.findLink(token)
    if (!link) throw new HostError(401, linkMessage)
    return this.createSession(link.ownerCookie)
  }

  private findLink(token: string) {
    if (!/^[0-9a-f]{64}$/.test(token)) return undefined
    const given = Buffer.from(token)
    return [...this.links.values()].find((link) => timingSafeEqual(given, Buffer.from(link.token)))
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
    this.links.clear()
    for (const session of this.sessions.values()) session.ownerCookie = undefined
    this.sessions.clear()
  }
}
