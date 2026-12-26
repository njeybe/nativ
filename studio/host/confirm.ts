import { createHash, randomInt, timingSafeEqual } from 'node:crypto'

export type KeyAction = 'save' | 'remove'
export type Verdict = 'ok' | 'wrong' | 'ended' | 'none'

const CODE_MS = 120_000
const WAIT_MS = 30_000
const TRIES = 3

const LABELS: Record<string, string> = {
  'claude-api': 'Claude API',
  'openai-api': 'OpenAI API',
  'gemini-api': 'Gemini API',
}
const VERBS: Record<KeyAction, string> = { save: 'add a key', remove: 'remove a key' }

type Open = {
  session: string
  action: KeyAction
  provider: string
  code: string
  expiresAt: number
  wrong: number
}

// Hashing gives both sides the same length, so the comparison takes the same time for any input.
function same(given: string, code: string) {
  const digest = (text: string) => createHash('sha256').update(text).digest()
  return timingSafeEqual(digest(given), digest(code))
}

// One open code at a time: it works once, for one session, action and provider.
export class Confirm {
  private open: Open | undefined
  private waitUntil = 0
  private readonly print: (line: string) => void
  private readonly now: () => number

  constructor(print: (line: string) => void, now: () => number = Date.now) {
    this.print = print
    this.now = now
  }

  /** Prints a new code on the terminal; false while the wait after wrong tries runs. */
  request(session: string, action: KeyAction, provider: string): boolean {
    const at = this.now()
    if (at < this.waitUntil) return false
    const code = String(randomInt(0, 1_000_000)).padStart(6, '0')
    this.open = { session, action, provider, code, expiresAt: at + CODE_MS, wrong: 0 }
    const line = 'Studio code to ' + VERBS[action] + ' for ' + LABELS[provider] + ': ' + code
    this.print(line + ' (valid 2 minutes)')
    return true
  }

  verify(session: string, action: KeyAction, provider: string, given: string): Verdict {
    const open = this.open
    if (!open || open.session !== session) return 'none'
    if (this.now() >= open.expiresAt) {
      this.open = undefined
      return 'none'
    }
    if (action === open.action && provider === open.provider && same(given, open.code)) {
      this.open = undefined
      return 'ok'
    }
    open.wrong++
    if (open.wrong < TRIES) return 'wrong'
    this.open = undefined
    this.waitUntil = this.now() + WAIT_MS
    return 'ended'
  }
}
