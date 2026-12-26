import { z } from 'zod'
import type { JobStatus } from '../job-status'

const signInJob = z.discriminatedUnion('state', [
  z.object({ state: z.literal('running') }),
  z.object({ state: z.literal('done'), connected: z.boolean() }),
  z.object({ state: z.literal('failed'), message: z.string() }),
  z.object({ state: z.literal('unknown') }),
])
export const signInReplySchema = z.object({ ok: z.literal(true), job: signInJob })
export type SignInView = z.infer<typeof signInJob>
export type SignInStatus = JobStatus<SignInView>

const COMMANDS: Record<string, string> = {
  'claude-cli': 'claude auth login',
  'codex-cli': 'codex login',
  'antigravity-cli': 'agy',
}

// The command the person can copy while a sign-in runs; undefined for a provider without one.
export function signInCommand(provider: string): string | undefined {
  return Object.hasOwn(COMMANDS, provider) ? COMMANDS[provider] : undefined
}

// No second start while one runs, and none after a lost reply until the host has answered.
export function canStart(status: SignInStatus) {
  return status.state !== 'starting' && status.state !== 'running' && status.state !== 'lost'
}
