import { createHash, randomInt, timingSafeEqual } from 'node:crypto'

export type KeyAction = 'save' | 'remove'
export type Verdict = 'ok' | 'wrong' | 'ended' | 'none' | 'wait'

const CODE_MS = 120_000
const TRIES = 3
const ISSUE_GAP_MS = 5_000
const ISSUE_WINDOW_MS = 600_000
const ISSUE_LIMIT = 10
const WARNING =
  'Three wrong codes were entered in Studio. If this was not you, press Ctrl+C to stop Studio.'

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
}

// Hashing gives both sides the same length, so the comparison takes the same time for any input.
function same(given: string, code: string) {
  const digest = (text: string) => createHash('sha256').update(text).digest()
  return timingSafeEqual(digest(given), digest(code))
}

// The first round waits 30 seconds, the second 2 minutes, every later round 10 minutes.
function roundWait(round: number) {
  if (round === 1) return 30_000
  if (round === 2) return 120_000
  return 600_000
}

// One open code at a time, counted for the whole host: a wrong try on any code,
// session, action or provider counts, and a correct code resets the count.
export class Confirm {
  private open: Open | undefined
  private wrong = 0
  private waitUntil = 0
  private issued: number[] = []
  private readonly print: (line: string) => void
  private readonly now: () => number

  constructor(print: (line: string) => void, now: () => number = Date.now) {
    this.print = print
    this.now = now
  }

  /** Prints a new code; returns 0 when it is printed, else the whole seconds to wait. */
  request(session: string, action: KeyAction, provider: string): number {
    const at = this.now()
    const wait = Math.max(this.waitUntil - at, this.issueWait(at))
    if (wait > 0) return Math.ceil(wait / 1000)
    const code = String(randomInt(0, 1_000_000)).padStart(6, '0')
    this.open = { session, action, provider, code, expiresAt: at + CODE_MS }
    this.issued.push(at)
    const line = 'Studio code to ' + VERBS[action] + ' for ' + LABELS[provider] + ': ' + code
    this.print(line + ' (valid 2 minutes)')
    return 0
  }

  /** Whole seconds until a code may be checked or requested again. */
  waitSeconds(): number {
    return Math.ceil(Math.max(this.waitUntil - this.now(), 0) / 1000)
  }

  verify(session: string, action: KeyAction, provider: string, given: string): Verdict {
    const at = this.now()
    if (at < this.waitUntil) return 'wait'
    const open = this.liveCode(at)
    const matches =
      open !== undefined &&
      open.session === session &&
      open.action === action &&
      open.provider === provider
    if (matches && same(given, open.code)) {
      this.open = undefined
      this.wrong = 0
      return 'ok'
    }
    this.wrong++
    if (this.wrong % TRIES !== 0) return open ? 'wrong' : 'none'
    this.open = undefined
    this.waitUntil = at + roundWait(this.wrong / TRIES)
    this.print(WARNING)
    return 'ended'
  }

  private liveCode(at: number) {
    if (this.open && at >= this.open.expiresAt) this.open = undefined
    return this.open
  }

  private issueWait(at: number) {
    this.issued = this.issued.filter((time) => at - time < ISSUE_WINDOW_MS)
    const last = this.issued[this.issued.length - 1]
    const gap = last === undefined ? 0 : last + ISSUE_GAP_MS - at
    const full = this.issued.length < ISSUE_LIMIT ? 0 : this.issued[0] + ISSUE_WINDOW_MS - at
    return Math.max(gap, full, 0)
  }
}
