import { z } from 'zod';

/**
 * Versioned contract between Core's loopback Studio API and the Studio host.
 * This file imports only zod so Studio can load it directly (Vite and Node type stripping).
 *
 * Change rules:
 * - Adding an optional field or a route is a MINOR bump.
 * - Removing or renaming a field or a route, or changing a type, is a MAJOR bump.
 */
export const STUDIO_API_VERSION = '1.5.0';

export const STUDIO_API_CHANGE_RULES = {
  minor: ['add an optional field', 'add a route'],
  major: ['remove a field', 'rename a field', 'remove a route', 'rename a route', 'change a type'],
} as const;

// Required fields are strict; extra fields pass through so additive changes stay compatible.
const open = <T extends z.ZodRawShape>(shape: T) => z.looseObject(shape);

export const versionResponse = open({ api: z.string(), core: z.string() });

export const sessionResponse = open({ ok: z.literal(true), human: z.boolean() });

const taskSchema = open({
  id: z.string(),
  title: z.string(),
  status: z.string(),
  isAvailable: z.boolean(),
  recommendedModel: z.string().nullable(),
  verificationCommand: z.string().nullable().optional(),
});

const milestoneSchema = open({
  id: z.string(),
  name: z.string(),
  progressPercentage: z.number(),
  tasks: z.array(taskSchema),
});

export const tasksResponse = open({
  ok: z.literal(true),
  projectName: z.string().nullable(),
  overallStatus: z.string().nullable(),
  activeMilestoneId: z.string().nullable(),
  milestones: z.array(milestoneSchema),
});

const attentionCardSchema = open({
  id: z.string(),
  kind: z.string(),
  provider: z.string().nullable(),
  model: z.string().nullable(),
  roles: z.array(z.string()),
  runIds: z.array(z.string()),
  taskIds: z.array(z.string()),
  message: z.string(),
  actions: z.array(z.unknown()),
  raisedAt: z.string(),
  resolvedAt: z.string().nullable(),
});

export const attentionResponse = open({ ok: z.literal(true), cards: z.array(attentionCardSchema) });

export const attentionActResponse = open({
  ok: z.literal(true),
  card: attentionCardSchema,
  message: z.string(),
});

const providerModelSchema = open({ id: z.string(), label: z.string(), locked: z.boolean() });

const providerSchema = open({
  id: z.string(),
  family: z.string(),
  label: z.string(),
  state: z.string(),
  models: z.array(providerModelSchema),
});

export const providersResponse = open({ ok: z.literal(true), providers: z.array(providerSchema) });

const settingsIssueSchema = open({ role: z.string(), model: z.string(), message: z.string() });

export const settingsResponse = open({
  ok: z.literal(true),
  settings: z.record(z.string(), z.unknown()),
  defaults: z.record(z.string(), z.unknown()),
  issues: z.array(settingsIssueSchema),
});

export const settingsSaveResponse = open({
  ok: z.literal(true),
  settings: z.record(z.string(), z.unknown()),
});

const taskRefSchema = open({ id: z.string() });

const activityLaneSchema = open({
  id: z.string(),
  kind: z.string(),
  status: z.string(),
  role: z.string().nullable(),
  model: z.string().nullable(),
  effort: z.string().nullish(),
  startedAt: z.string(),
  lastAt: z.string(),
  task: taskRefSchema.nullable(),
});

const activityEventSchema = open({
  at: z.string(),
  kind: z.string(),
  lane: open({ id: z.string(), role: z.string().nullish() }),
  task: taskRefSchema.nullish(),
  data: z.record(z.string(), z.unknown()),
});

export const activityResponse = open({
  ok: z.literal(true),
  lanes: z.array(activityLaneSchema),
  events: z.array(activityEventSchema),
});

const escalationSchema = open({
  id: z.string(),
  taskId: z.string(),
  status: z.string(),
  type: z.string(),
  timestamp: z.string(),
  summary: z.string().nullish(),
  classification: z.string().nullish(),
  triage: open({ classification: z.string().nullish() }).nullish(),
  humanDecision: z.unknown().optional(),
  seen: z.string().optional(),
});

export const escalationsResponse = open({
  ok: z.literal(true),
  escalations: z.array(escalationSchema),
});

const proofArtifactSchema = open({ file: z.string() });

const proofCriterionSchema = open({
  id: z.string(),
  text: z.string(),
  outcome: z.string(),
  reason: z.string().nullish(),
  stale: z.boolean(),
  manualReview: z.boolean().optional(),
  artifacts: z.array(proofArtifactSchema),
});

export const proofsResponse = open({
  ok: z.literal(true),
  task: z.string(),
  attempt: z.string().nullable(),
  criteria: z.array(proofCriterionSchema),
});

export const proofDecideResponse = open({
  ok: z.literal(true),
  task: z.string(),
  criterion: z.string(),
  result: z.string(),
  message: z.string(),
});

const planChangeSchema = open({
  id: z.string(),
  status: z.string(),
  taskId: z.string(),
  change: z.unknown(),
  reason: z.string(),
  createdAt: z.string(),
  seen: z.string().optional(),
  decisionNote: z.string().optional(),
  check: open({ ok: z.boolean(), reason: z.string().nullable() }).optional(),
  effects: open({ rewired: z.array(z.unknown()) }).optional(),
});

export const planChangesResponse = open({
  ok: z.literal(true),
  changes: z.array(planChangeSchema),
  human: z.boolean(),
});

export const planChangeDecideResponse = open({
  ok: z.literal(true),
  change: planChangeSchema,
  message: z.string(),
});

const learningSchema = open({
  id: z.string(),
  status: z.string(),
  insight: z.string(),
  details: z.string().optional(),
  role: z.string().optional(),
  files: z.array(z.string()).optional(),
  taskId: z.string().optional(),
  createdAt: z.string(),
  decidedAt: z.string().optional(),
  decisionNote: z.string().optional(),
  seen: z.string(),
});

export const learningsResponse = open({
  ok: z.literal(true),
  learnings: z.array(learningSchema),
});

export const learningDecideResponse = open({
  ok: z.literal(true),
  learning: learningSchema.partial({ seen: true }),
  message: z.string(),
});

export const escalationResolveResponse = open({
  ok: z.literal(true),
  message: z.string(),
  unblockedTaskId: z.string().nullable(),
});

const queueRunSchema = open({ runId: z.string(), taskId: z.string() });

const queueViewSchema = open({
  running: z.boolean(),
  state: z.string(),
  host: z.string().nullable(),
  startedAt: z.string().nullable(),
  milestoneId: z.string().nullable(),
  branch: z.string().nullable(),
  concurrency: z.number(),
  resumeAt: z.number().nullable(),
  holding: z.array(z.unknown()),
  activeRuns: z.array(queueRunSchema),
  pausedRuns: z.array(queueRunSchema),
});

export const queueResponse = open({ ok: z.literal(true), queue: queueViewSchema });

export const queueActionResponse = open({
  ok: z.literal(true),
  queue: queueViewSchema,
  message: z.string().optional(),
});

export const stopResponse = open({
  ok: z.literal(true),
  active: z.boolean(),
  taskId: z.string().nullable(),
});

export const taskActionResponse = open({
  ok: z.literal(true),
  task: open({ id: z.string(), title: z.string(), status: z.string() }),
});

const runnerRunSchema = open({
  runId: z.string(),
  taskId: z.string(),
  status: z.string(),
  engine: z.string(),
  model: z.string().nullable(),
  startedAt: z.string(),
  endedAt: z.string().nullable(),
});

export const taskDispatchResponse = open({ ok: z.literal(true), run: runnerRunSchema });

export const taskAbortResponse = open({
  ok: z.literal(true),
  taskId: z.string(),
  status: z.string(),
  message: z.string(),
});

export const reviewBulkResponse = open({
  ok: z.literal(true),
  batchId: z.string().nullable(),
  approved: z.array(z.string()),
  skipped: z.array(open({ id: z.string(), reason: z.string() })),
  undoUntil: z.string().nullable(),
});

export const reviewBulkUndoResponse = open({
  ok: z.literal(true),
  reverted: z.array(z.unknown()),
  failed: z.array(z.unknown()),
});

const runViewSchema = open({
  runId: z.string(),
  taskId: z.string(),
  status: z.string(),
  engine: z.string(),
  model: z.string().nullable(),
  branch: z.string().nullable(),
  worktreeDir: z.string(),
  command: z.string(),
  startedAt: z.string(),
  endedAt: z.string().nullable(),
  durationMs: z.number().nullable(),
  exitCode: z.number().nullable(),
  timedOut: z.boolean(),
  logBytes: z.number(),
  error: z.string().nullable(),
  usage: z.unknown(),
});

export const taskRunsResponse = open({ ok: z.literal(true), runs: z.array(runViewSchema) });

export const taskLogsResponse = open({
  ok: z.literal(true),
  taskId: z.string(),
  runId: z.string().nullable(),
  status: z.string(),
  totalBytes: z.number(),
  log: z.string(),
  truncated: z.boolean(),
});

const changedFileSchema = open({
  path: z.string(),
  added: z.number(),
  removed: z.number(),
  status: z.string(),
});

export const taskChangesResponse = open({
  ok: z.literal(true),
  taskId: z.string(),
  scope: z.string(),
  base: z.string().nullable(),
  files: z.array(changedFileSchema),
  diff: z.string().optional(),
  diffTruncated: z.boolean().optional(),
  bookkeepingHidden: z.number(),
});

const transcriptEventSchema = open({
  v: z.number(),
  seq: z.number(),
  at: z.string(),
  step: z.number(),
  kind: z.string(),
});

export const laneTranscriptResponse = open({
  ok: z.literal(true),
  events: z.array(transcriptEventSchema),
});

export const runTranscriptResponse = open({
  ok: z.literal(true),
  runId: z.string(),
  taskId: z.string().nullable(),
  events: z.number(),
  text: z.string(),
});

const worktreeSchema = open({
  path: z.string(),
  head: z.string(),
  branch: z.string(),
  isAgentWorktree: z.boolean(),
  taskId: z.string().optional(),
  taskStatus: z.string().nullable(),
  mergeEligible: z.boolean(),
  mergeBlockedReason: z.string().nullable(),
  agent: z.string().nullable(),
  provider: z.string().nullable(),
  model: z.string().nullable(),
  filesChanged: z.number(),
  aheadOfDev: z.number(),
  baseBranch: z.string(),
  gitError: z.string().nullable(),
  state: z.string(),
});

export const worktreesResponse = open({
  ok: z.literal(true),
  worktrees: z.array(worktreeSchema),
  baseBranch: z.string().nullable(),
});

// Exactly one of taskId or branch selects the worktree; the reply names both.
export const worktreeDiffResponse = open({
  ok: z.literal(true),
  taskId: z.string().nullable(),
  branch: z.string(),
  hasChanges: z.boolean(),
  filesChanged: z.array(z.string()),
  bookkeepingHidden: z.number(),
  diff: z.string(),
});

const tokenTotalsSchema = open({
  input: z.number(),
  output: z.number(),
  cacheRead: z.number(),
  cacheWrite: z.number(),
  fresh: z.number(),
});

const taskScoreSchema = open({
  taskId: z.string(),
  milestoneId: z.string(),
  doer: open({ role: z.string().nullable(), model: z.string().nullable(), lane: z.string().nullable() }),
  attempts: z.array(open({ at: z.string(), pass: z.boolean(), class: z.string() })),
  firstTry: z.boolean().nullable(),
  attemptsToPass: z.number().nullable(),
  violations: z.record(z.string(), z.number()),
  tokens: tokenTotalsSchema,
  costUsd: z.number().nullable(),
  shape: open({ issues: z.number(), byKind: z.record(z.string(), z.number()) }),
  lines: open({ added: z.number(), removed: z.number() }).nullable(),
  findings: z.record(z.string(), open({ high: z.number(), medium: z.number(), low: z.number() })),
  fixedBy: z.array(open({ taskId: z.string(), reason: z.string() })),
});

export const scorecardTaskResponse = open({ ok: z.literal(true), task: taskScoreSchema });

export const homeResponse = open({
  ok: z.literal(true),
  tiles: z.array(z.string()),
  density: z.string(),
});

export const STUDIO_API_SCHEMAS = {
  'GET /api/pipeline/version': versionResponse,
  'GET /api/pipeline/session': sessionResponse,
  'GET /api/pipeline/tasks': tasksResponse,
  'GET /api/pipeline/activity': activityResponse,
  'GET /api/pipeline/escalations': escalationsResponse,
  'GET /api/pipeline/attention': attentionResponse,
  'POST /api/pipeline/attention/act': attentionActResponse,
  'GET /api/pipeline/providers': providersResponse,
  'GET /api/pipeline/settings': settingsResponse,
  'PUT /api/pipeline/settings': settingsSaveResponse,
  'GET /api/pipeline/proofs': proofsResponse,
  'POST /api/pipeline/proofs/decide': proofDecideResponse,
  'GET /api/pipeline/plan-changes': planChangesResponse,
  'POST /api/pipeline/plan-changes/decide': planChangeDecideResponse,
  'GET /api/pipeline/learnings': learningsResponse,
  'POST /api/pipeline/learnings/decide': learningDecideResponse,
  'POST /api/pipeline/escalations/resolve': escalationResolveResponse,
  'GET /api/pipeline/queue': queueResponse,
  'POST /api/pipeline/queue/start': queueActionResponse,
  'POST /api/pipeline/queue/pause': queueActionResponse,
  'POST /api/pipeline/queue/stop': queueActionResponse,
  'POST /api/pipeline/stop': stopResponse,
  'POST /api/pipeline/tasks/action': taskActionResponse,
  'POST /api/pipeline/tasks/dispatch': taskDispatchResponse,
  'POST /api/pipeline/tasks/abort': taskAbortResponse,
  'POST /api/pipeline/review/bulk': reviewBulkResponse,
  'POST /api/pipeline/review/bulk/undo': reviewBulkUndoResponse,
  'GET /api/pipeline/tasks/runs': taskRunsResponse,
  'GET /api/pipeline/tasks/logs': taskLogsResponse,
  'GET /api/pipeline/tasks/changes': taskChangesResponse,
  'GET /api/pipeline/transcripts/lane': laneTranscriptResponse,
  'GET /api/pipeline/runs/transcript': runTranscriptResponse,
  'GET /api/pipeline/worktrees': worktreesResponse,
  'GET /api/pipeline/worktrees/diff': worktreeDiffResponse,
  'GET /api/pipeline/scorecard/task': scorecardTaskResponse,
  'GET /api/pipeline/studio/home': homeResponse,
  'PUT /api/pipeline/studio/home': homeResponse,
} as const;

export type CompatibilityResult = { ok: true } | { ok: false; reason: string };

function parseVersion(text: string): { major: number; minor: number } | null {
  const match = /^(\d+)\.(\d+)\.\d+/.exec(text);
  if (!match) return null;
  return { major: Number(match[1]), minor: Number(match[2]) };
}

/** Compatible when the majors match and the server's minor is at least the client's minor. */
export function checkCompatibility(server: string, client: string): CompatibilityResult {
  const s = parseVersion(server);
  const c = parseVersion(client);
  if (!s) return { ok: false, reason: `Server version "${server}" is not a semantic version` };
  if (!c) return { ok: false, reason: `Client version "${client}" is not a semantic version` };
  if (s.major !== c.major) {
    return { ok: false, reason: `Major mismatch: server ${server}, client ${client}` };
  }
  if (s.minor < c.minor) {
    return { ok: false, reason: `Server ${server} is older than client ${client}; update nativ` };
  }
  return { ok: true };
}
