import type { Snapshot } from './contract.ts'

export const unmatchedLabel = 'No matching task'

export function inbox({ requests, history }: Snapshot) {
  // The host selects owner decisions, including requests for tasks outside the current plan.
  return {
    pending: requests,
    count: requests.length,
    history,
    tooltip: requests.some((item) => !item.matched) ? unmatchedLabel : undefined,
  }
}
