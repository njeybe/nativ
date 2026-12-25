export const pages = ['Overview', 'Agents', 'Tasks', 'Activity', 'Models'] as const
export type Page = (typeof pages)[number]
