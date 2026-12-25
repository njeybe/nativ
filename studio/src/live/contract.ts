import { z } from 'zod'

// Raised when the browser needs a host that is newer; the host refuses lower numbers.
export const STUDIO_CLIENT = 1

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
  verify: text.nullable(),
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
const past = z.object({
  id: text,
  role: text.nullable(),
  task: text.nullable(),
  model: text.nullable(),
  effort: text.nullable(),
  result: z.enum(['Completed', 'Aborted', 'Stopped']),
  started: timestamp,
  ended: timestamp,
  subagent: z.boolean(),
})
const verdict = z.object({
  at: timestamp,
  task: text,
  criterion: text,
  result: z.enum(['pass', 'fail']),
  actor: text.nullable(),
})
const request = z.object({
  id: text,
  source: z.enum(['access', 'escalation', 'plan-change', 'lesson']),
  title: text,
  reason: text,
  tasks: z.array(text),
  raised: timestamp,
  sensitive: z.boolean(),
  // Set by the host with the same rule its bulk approval enforces.
  bulk: z.boolean(),
  // False when no plan task has the id; the item still shows with its own title.
  matched: z.boolean(),
  change: z.string().max(2000),
  impact: z.string().max(2000),
  recommendation: text.nullable(),
  alternatives: z.array(text),
  // Core's content stamp for the stale check, when it gives one.
  version: text.nullable(),
})
const decided = z.object({
  id: text,
  decision: text,
  actor: text.nullable(),
  at: timestamp,
  tasks: z.array(text).default([]),
})
const catalog = z.object({ provider: text, id: text, efforts: z.array(effort) })

export const planSchema = z.object({
  state: z.enum(['idle', 'running', 'paused', 'stopping']),
  // True when the pause waits for the current step to finish.
  afterStep: z.boolean().optional(),
})

export const snapshotSchema = z.object({
  project: text,
  active: text.nullable(),
  at: timestamp,
  milestones: z.array(z.object({ id: text, name: text, completed: z.boolean(), archived: z.boolean() })),
  tasks: z.array(task),
  lanes: z.array(lane),
  events: z.array(event),
  // Older saved summaries have neither list.
  past: z.array(past).default([]),
  verdicts: z.array(verdict).default([]),
  requests: z.array(request),
  history: z.array(decided).default([]),
  roles: z.array(choice),
  models: z.array(catalog),
  // Older saved summaries have no plan state.
  plan: planSchema.default({ state: 'idle' }),
})
export const sessionSchema = z.object({
  snapshot: snapshotSchema,
  device: text,
  expires: timestamp,
  owner: z.boolean(),
  // True when the session was opened in this computer's own browser.
  local: z.boolean().default(false),
  canEdit: z.boolean(),
  pushKey: text.nullable(),
  subscribed: z.boolean(),
  // Owners only: failed is a failed provider read, none is a read with nothing connected.
  providers: z.enum(['ok', 'failed', 'none']).optional(),
})

export type PlanState = z.infer<typeof planSchema>
export type Snapshot = z.infer<typeof snapshotSchema>
export type Session = z.infer<typeof sessionSchema>
export type Assignment = z.infer<typeof choice>
export type Change = z.infer<typeof changeSchema>
export type Work = z.infer<typeof task>
export type Lane = z.infer<typeof lane>
export type Entry = z.infer<typeof event>
export type PastRun = z.infer<typeof past>
export type Verdict = z.infer<typeof verdict>
export type RequestCard = z.infer<typeof request>
export type DecidedItem = z.infer<typeof decided>
export type CatalogItem = z.infer<typeof catalog>

const artifact = z.object({
  check: text,
  kind: z.enum(['screenshot', 'recording', 'requests', 'console']),
  name: text,
  size: z.number().int().nonnegative(),
})
const criterion = z.object({
  id: text,
  text: z.string().max(2000),
  outcome: text,
  reason: z.string().max(2000).nullable(),
  stale: z.boolean(),
  review: z.boolean(),
  artifacts: z.array(artifact),
})

export const proofSchema = z.object({
  task: text,
  attempt: text.nullable(),
  criteria: z.array(criterion),
})
export const decisionSchema = z.strictObject({
  task: text,
  criterion: text,
  result: z.enum(['pass', 'fail']),
  note: z.string().max(500).optional(),
})

// Device routes: only this computer's owner calls them, so every body and reply is strict.
export const accessSchema = z.enum(['viewer', 'owner'])
export const pairSchema = z.strictObject({ code: z.string(), access: accessSchema.optional() })
export const codeSchema = z.strictObject({ access: accessSchema })
export const removeSchema = z.strictObject({ id: text })
export const addressSchema = z.strictObject({ origin: text.nullable() })
export const codeReplySchema = z.strictObject({
  code: text,
  expires: timestamp,
  link: text.nullable(),
})
export const devicesSchema = z.strictObject({
  address: z.strictObject({
    origin: text.nullable(),
    source: z.enum(['command', 'saved']).nullable(),
    active: z.boolean(),
    port: z.number().int().nonnegative(),
    savedPort: z.number().int().nonnegative().nullable(),
  }),
  devices: z.array(
    z.strictObject({
      id: text,
      owner: z.boolean(),
      local: z.boolean(),
      current: z.boolean(),
      expires: timestamp,
    }),
  ),
  pending: z.strictObject({ access: accessSchema, expires: timestamp }).nullable(),
})

export type Proof = z.infer<typeof proofSchema>
export type ProofCriterion = z.infer<typeof criterion>
export type ProofArtifact = z.infer<typeof artifact>
export type Decision = z.infer<typeof decisionSchema>

// Owner-only detail reads. The host forwards Core's validated replies; these are the fields
// the browser reads, and every call is fetched on demand, never saved offline.
export type RunView = {
  runId: string
  taskId: string
  status: string
  engine: string
  model: string | null
  branch: string | null
  startedAt: string
  endedAt: string | null
  durationMs: number | null
  exitCode: number | null
  timedOut: boolean
  logBytes: number
  error: string | null
}
export type RunsReply = { ok: true; runs: RunView[] }
export type LogsReply = {
  ok: true
  taskId: string
  runId: string | null
  status: string
  totalBytes: number
  log: string
  truncated: boolean
}
export type ChangedFile = { path: string; added: number; removed: number; status: string }
export type ChangesReply = {
  ok: true
  taskId: string
  scope: string
  base: string | null
  files: ChangedFile[]
  diff?: string
  diffTruncated?: boolean
  bookkeepingHidden: number
}
export type TranscriptEvent = {
  v: number
  seq: number
  at: string
  step: number
  kind: string
  [field: string]: unknown
}
export type LaneTranscriptReply = { ok: true; events: TranscriptEvent[] }
export type RunTranscriptReply = {
  ok: true
  runId: string
  taskId: string | null
  events: number
  text: string
}
export type WorktreeView = {
  path: string
  head: string
  branch: string
  isAgentWorktree: boolean
  taskId?: string
  taskStatus: string | null
  mergeEligible: boolean
  mergeBlockedReason: string | null
  agent: string | null
  provider: string | null
  model: string | null
  filesChanged: number
  aheadOfDev: number
  baseBranch: string
  gitError: string | null
  state: string
}
export type WorktreesReply = { ok: true; worktrees: WorktreeView[]; baseBranch: string | null }
export type WorktreeDiffReply = {
  ok: true
  taskId: string | null
  branch: string
  hasChanges: boolean
  filesChanged: string[]
  bookkeepingHidden: number
  diff: string
}
export type TaskScore = {
  taskId: string
  milestoneId: string
  doer: { role: string | null; model: string | null; lane: string | null }
  attempts: { at: string; pass: boolean; class: string }[]
  firstTry: boolean | null
  attemptsToPass: number | null
  violations: Record<string, number>
  tokens: { input: number; output: number; cacheRead: number; cacheWrite: number; fresh: number }
  costUsd: number | null
  lines: { added: number; removed: number } | null
  findings: Record<string, { high: number; medium: number; low: number }>
  fixedBy: { taskId: string; reason: string }[]
}
export type ScorecardReply = { ok: true; task: TaskScore }
export type HomeLayout = { tiles: string[]; density: string }
export type HomeReply = HomeLayout & { ok: true }
export type SettingValues = Record<string, number>
export type SettingsReply = { ok: true; values: SettingValues }
