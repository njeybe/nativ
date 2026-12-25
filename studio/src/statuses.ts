export const states = ['Done', 'Running', 'Queued', 'Blocked'] as const
export type Status = (typeof states)[number]
