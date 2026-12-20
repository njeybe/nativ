import { z } from 'zod'

const text = z.string().min(1).max(512)
const timestamp = z.number().int().nonnegative()
const effort = z.enum(['low', 'medium', 'high', 'max'])
const choice = z.strictObject({
  role: text,
  provider: text,
  model: text.nullable(),
  effort: effort.nullable(),
})

export const changeSchema = z.strictObject({ expected: choice, next: choice })

const task = z.object({
  id: text,
  role: text,
  title: text,
  milestone: text,
  status: z.enum(['Running', 'Blocked', 'Queued', 'Done', 'Dropped']),
  reason: text.nullable(),
  waiting: z.array(text),
  planned: text.nullable(),
})
const lane = z.object({
  id: text,
  role: text,
  task: text.nullable(),
  model: text.nullable(),
  effort: text.nullable(),
  state: z.enum(['Working', 'Checking', 'Paused', 'Waiting']),
  started: timestamp,
  updated: timestamp,
  subagent: z.boolean(),
  step: text,
})
const event = z.object({
  at: timestamp,
  role: text,
  task: text.nullable(),
  label: text,
  state: z.enum(['Running', 'Blocked', 'Done', 'Queued']),
})
const request = z.object({
  id: text,
  title: text,
  reason: text,
  tasks: z.array(text),
  raised: timestamp,
})
const catalog = z.object({ provider: text, id: text, efforts: z.array(effort) })

export const snapshotSchema = z.object({
  project: text,
  active: text.nullable(),
  at: timestamp,
  milestones: z.array(z.object({ id: text, name: text, completed: z.boolean(), archived: z.boolean() })),
  tasks: z.array(task),
  lanes: z.array(lane),
  events: z.array(event),
  requests: z.array(request),
  roles: z.array(choice),
  models: z.array(catalog),
})
export const sessionSchema = z.object({
  snapshot: snapshotSchema,
  device: text,
  expires: timestamp,
  owner: z.boolean(),
  canEdit: z.boolean(),
  pushKey: text.nullable(),
  subscribed: z.boolean(),
})

export type Snapshot = z.infer<typeof snapshotSchema>
export type Session = z.infer<typeof sessionSchema>
export type Assignment = z.infer<typeof choice>
export type Change = z.infer<typeof changeSchema>
export type Work = z.infer<typeof task>
export type Lane = z.infer<typeof lane>
export type Entry = z.infer<typeof event>
export type RequestCard = z.infer<typeof request>
export type CatalogItem = z.infer<typeof catalog>
