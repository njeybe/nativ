import { z } from 'zod'
import { ApiError } from '../client.ts'

const signInJob = z.discriminatedUnion('state', [
  z.object({ state: z.literal('running') }),
  z.object({ state: z.literal('done'), connected: z.boolean() }),
  z.object({ state: z.literal('failed'), message: z.string() }),
  z.object({ state: z.literal('unknown') }),
])
export const signInReplySchema = z.object({ ok: z.literal(true), job: signInJob })
export type SignInView = z.infer<typeof signInJob>

// Local states come before the host's answer: starting, and lost when the start reply never came.
export type SignInStatus = SignInView | { state: 'idle' | 'starting' | 'lost' }
export type Entry = { provider: string; status: SignInStatus }

export const pollMs = 1500
export const idle: SignInStatus = { state: 'idle' }

const COMMANDS: Record<string, string> = {
  'claude-cli': 'claude auth login',
  'codex-cli': 'codex login',
  'antigravity-cli': 'agy',
}

// The command the person can copy while a sign-in runs; undefined for a provider without one.
export function signInCommand(provider: string): string | undefined {
  return Object.hasOwn(COMMANDS, provider) ? COMMANDS[provider] : undefined
}

export function statusFor(entry: Entry | undefined, provider: string): SignInStatus {
  return entry?.provider === provider ? entry.status : idle
}

// A refusal is a real failure. A lost or unavailable reply may still have started the sign-in.
export function startFailure(error: unknown): SignInStatus {
  if (error instanceof ApiError && error.status < 500) {
    return { state: 'failed', message: error.message }
  }
  return { state: 'lost' }
}

// Only a sign-in that may still run, or whose start was lost, is read again.
export function needsPoll(status: SignInStatus) {
  return status.state === 'running' || status.state === 'lost'
}

// A lost start is read at once; a running sign-in waits one poll interval.
export function firstPollMs(status: SignInStatus) {
  return status.state === 'lost' ? 0 : pollMs
}

// No second start while one runs, and none after a lost reply until the host has answered.
export function canStart(status: SignInStatus) {
  return status.state !== 'starting' && status.state !== 'running' && status.state !== 'lost'
}

// The entry a read of the sign-in leaves behind.
export function nextEntry(provider: string, view: SignInView): Entry {
  return { provider, status: view }
}
