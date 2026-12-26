import { api } from '../client'
import { useJobState } from '../useJob'
import {
  canStart,
  signInCommand,
  signInReplySchema,
  type SignInView,
} from './sign-in-steps'

async function readSignIn(provider: string): Promise<SignInView> {
  const query = new URLSearchParams({ provider })
  return signInReplySchema.parse(await api('providers/connect?' + query.toString())).job
}

async function startSignIn(provider: string): Promise<SignInView> {
  return signInReplySchema.parse(await api('providers/connect', 'POST', { provider })).job
}

// The sign-in runs in the background on the host; its state is read until it settles.
export function useSignIn(provider: string) {
  const job = useJobState<SignInView>(readSignIn, provider, canStart)
  return {
    status: job.status,
    command: signInCommand(provider),
    start: () => job.start(() => startSignIn(provider)),
  }
}
