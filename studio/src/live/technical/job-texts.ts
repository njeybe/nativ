export const offlineText = 'Studio can’t reach nativ on this computer.'

export type JobWords = { text: string; tone: 'wait' }
export type UnconfirmedState = 'lost' | 'unknown'

// Both say the result is not known. They use the attention color, never the problem color.
export const unconfirmedWords: Record<UnconfirmedState, JobWords> = {
  lost: { text: 'Reply lost. Check the latest state before trying again.', tone: 'wait' },
  unknown: {
    text: 'Studio could not confirm the result. Check the latest state before trying again.',
    tone: 'wait',
  },
}

export function unconfirmedOf(state: string): JobWords | undefined {
  if (state !== 'lost' && state !== 'unknown') return undefined
  return unconfirmedWords[state]
}
