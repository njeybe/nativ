import { z } from 'zod';

/**
 * Versioned contract between Core's loopback Studio API and the Studio host.
 * This file imports only zod so Studio can load it directly (Vite and Node type stripping).
 *
 * Change rules:
 * - Adding an optional field or a route is a MINOR bump.
 * - Removing or renaming a field or a route, or changing a type, is a MAJOR bump.
 */
export const STUDIO_API_VERSION = '1.7.0';

export const STUDIO_API_CHANGE_RULES = {
  minor: ['add an optional field', 'add a route'],
  major: ['remove a field', 'rename a field', 'remove a route', 'rename a route', 'change a type'],
} as const;

// Required fields are strict; extra fields pass through so additive changes stay compatible.
const open = <T extends z.ZodRawShape>(shape: T) => z.looseObject(shape);

export const versionResponse = open({ api: z.string(), core: z.string() });

export const sessionResponse = open({ ok: z.literal(true), human: z.boolean() });

// Plain-words outcome of a task: every field optional, the date is one the team gave.
const outcomeSchema = open({
  title: z.string().optional(),
  result: z.string().optional(),
  problem: z.string().optional(),
  expectedAt: z.string().optional(),
});

const taskSchema = open({
  id: z.string(),
  title: z.string(),
  status: z.string(),
  isAvailable: z.boolean(),
  recommendedModel: z.string().nullable(),
  verificationCommand: z.string().nullable().optional(),
  outcome: outcomeSchema.optional(),
});

const milestoneSchema = open({
  id: z.string(),
  name: z.string(),
  progressPercentage: z.number(),
  outcomeName: z.string().optional(),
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

const providerModelSchema = open({
  id: z.string(),
  label: z.string(),
  efforts: z.array(z.string()).nullable(),
  tier: z.number().nullable(),
  locked: z.boolean(),
});

const providerSchema = open({
  id: z.string(),
  family: z.string(),
  label: z.string(),
  via: z.string().nullable(),
  state: z.string(),
  expiresAt: z.string().nullable(),
  keySource: z.enum(['environment', 'store']).optional(),
  models: z.array(providerModelSchema),
  fetchedAt: z.string(),
  error: z.string().optional(),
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
  removeBlockedReason: z.string().nullable(),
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

export const providerConnectResponse = open({
  ok: z.literal(true),
  state: z.string(),
  reason: z.string().nullable(),
});

// A saved key answers with its source; a refused one answers with a code and a reason.
export const providerKeyResponse = z.union([
  open({ ok: z.literal(true), source: z.string(), present: z.literal(true) }),
  open({
    ok: z.literal(false),
    code: z.string(),
    state: z.string(),
    present: z.literal(false),
    reason: z.string(),
  }),
]);

export const providerDisconnectResponse = open({ ok: z.literal(true), removed: z.boolean() });

export const worktreeActionResponse = open({ ok: z.literal(true), message: z.string() });

const agentStatsSchema = open({
  tasks: z.number(),
  firstTryRate: z.number().nullable(),
  costUsd: z.number().nullable(),
  runs: z.number(),
});

const agentCardSchema = open({
  key: z.string(),
  role: z.string(),
  taskId: z.string().nullable(),
  runId: z.string().nullable(),
  provider: z.string().nullable(),
  model: z.string().nullable(),
  effort: z.string().nullable(),
  state: z.enum(['working', 'checking', 'waiting', 'idle', 'paused']),
  step: z.number().nullable(),
  doing: z.string(),
  stats: agentStatsSchema,
});

export const agentsResponse = open({
  ok: z.literal(true),
  agents: z.array(agentCardSchema),
  notRecorded: z.number(),
});

const inboxMessageSchema = open({
  id: z.string(),
  at: z.string(),
  from: z.literal('owner'),
  text: z.string(),
  deliveredAt: z.string().nullable(),
  deliveredStep: z.number().nullable(),
  via: z.enum(['runner', 'hook', 'mcp', 'task-cli']).nullable(),
});

export const inboxResponse = open({
  ok: z.literal(true),
  messages: z.array(inboxMessageSchema),
  agentStep: z.number(),
});

export const inboxSendResponse = open({ ok: z.literal(true), message: inboxMessageSchema });

export const taskReleaseResponse = open({
  ok: z.literal(true),
  change: planChangeSchema,
  message: z.string(),
});

const triageRiskThresholds = ['safe_contracts_only', 'all_non_destructive'] as const;

export const triageEvaluateResponse = open({
  ok: z.literal(true),
  escalationId: z.string(),
  provider: z.string(),
  model: z.string(),
  source: z.enum(['claude', 'gemini', 'sandbox', 'deterministic']),
  latencyMs: z.number(),
  classification: z.enum(['AUTO_RESOLVE', 'REQUIRE_HUMAN_DECISION']),
  reasoning: z.string(),
  autoPatchApplied: z.boolean(),
  humanCard: z.unknown().optional(),
});

export const triageStatusResponse = open({
  ok: z.literal(true),
  provider: z.string(),
  model: z.string(),
  autoTriageEnabled: z.boolean(),
  riskThreshold: z.enum(triageRiskThresholds),
  hasApiKey: z.boolean(),
  stats: open({
    totalEvaluated: z.number(),
    autoResolved: z.number(),
    escalatedToHuman: z.number(),
  }),
});

export const triageConfigResponse = open({
  ok: z.literal(true),
  config: open({
    autoTriageEnabled: z.boolean(),
    riskThreshold: z.enum(triageRiskThresholds),
    model: z.string(),
  }),
});

const riskFileSchema = open({
  path: z.string(),
  score: z.number(),
  level: z.string(),
  tasks: z.array(z.string()),
  added: z.number().optional(),
  removed: z.number().optional(),
  reasons: z.array(z.unknown()),
});

// No ok field: the risk body is the ranking itself.
export const riskResponse = open({
  version: z.number(),
  ids: z.array(z.string()),
  base: z.string().nullable(),
  tasks: z.array(open({ id: z.string(), title: z.string(), status: z.string() })),
  summary: open({ high: z.number(), medium: z.number(), low: z.number() }),
  files: z.array(riskFileSchema),
  note: z.string().nullable(),
  generatedAt: z.string(),
});

const styleDecisionSchema = open({
  rule: z.string(),
  title: z.string(),
  count: z.number(),
  files: z.array(z.string()),
  command: z.string(),
});

const countsSchema = open({
  total: z.number(),
  completed: z.number(),
  inProgress: z.number(),
  pending: z.number(),
});

export const statusResponse = open({
  ok: z.literal(true),
  pipeline: open({
    version: z.string(),
    contracts: z.record(z.string(), z.boolean()),
    styleDecisions: z.array(styleDecisionSchema),
    milestones: countsSchema,
    tasks: open({
      total: z.number(),
      completed: z.number(),
      inProgress: z.number(),
      pending: z.number(),
      blocked: z.number(),
      dropped: z.number(),
      progressPercentage: z.number(),
    }),
    telemetry: open({
      totalTokens: z.number(),
      estimatedCostUsd: z.number(),
      actualSpendUsd: z.number().nullable(),
      cacheReadTokens: z.number(),
      cacheCreationTokens: z.number(),
      thinkingTokens: z.number(),
      cacheHitRate: z.number().nullable(),
      totalTasksTracked: z.number(),
      passRate: z.number(),
      circuitBreakerTrips: z.number(),
    }),
  }),
});

export const styleDecideResponse = open({
  ok: z.literal(true),
  decisions: z.array(z.unknown()),
  message: z.string(),
});

const digestEntrySchema = open({
  id: z.string(),
  at: z.string(),
  kind: z.enum(['lesson', 'plan_change', 'style', 'escalation', 'task_add']),
  ref: z.string(),
  taskId: z.string().optional(),
  summary: z.string(),
  decision: z.enum(['approved', 'rejected', 'applied']),
  decider: z.unknown(),
  reason: z.string().optional(),
  note: z.string().optional(),
  undo: open({ status: z.enum(['available', 'undone', 'unavailable', 'expired']) }),
  seenAt: z.string().optional(),
});

export const digestResponse = open({
  ok: z.literal(true),
  entries: z.array(digestEntrySchema),
  unread: z.number(),
});

export const digestUndoResponse = open({
  ok: z.literal(true),
  entry: digestEntrySchema,
  message: z.string(),
});

export const digestSeenResponse = open({ ok: z.literal(true), marked: z.number() });

export const benchmarksResponse = open({
  ok: z.literal(true),
  report: z.record(z.string(), z.unknown()).nullable(),
});

export const benchmarksRunResponse = open({
  ok: z.literal(true),
  report: z.record(z.string(), z.unknown()),
});

export const benchmarksSummaryResponse = open({
  ok: z.literal(true),
  measures: z.array(open({ id: z.string() })),
  rows: z.array(open({
    label: z.string(),
    passed: z.number(),
    total: z.number(),
    rate: z.number().nullable(),
    medianWallMs: z.number().nullable(),
  })),
  notRecorded: z.number(),
  trend: z.array(open({ milestoneId: z.string(), rate: z.number() })),
  suggestion: z.string().nullable(),
});

export const usageResponse = open({
  ok: z.literal(true),
  usage: open({
    windowStart: z.string().nullable(),
    freshTokens: z.number(),
    observedLimit: z.number().nullable(),
    share: z.number().nullable(),
    basis: z.enum(['observed', 'not-measured']),
    lastHitAt: z.string().nullable(),
  }),
  resetsAt: z.string().nullable(),
});

export const homeStatsResponse = open({
  ok: z.literal(true),
  spend: open({
    weekUsd: z.number().nullable(),
    highestDay: open({ day: z.string(), usd: z.number() }).nullable(),
    unpricedEvents: z.number(),
    days: z.array(open({ day: z.string(), usd: z.number().nullable() })),
  }),
  mix: open({
    since: z.string(),
    providers: z.array(open({ provider: z.string(), steps: z.number(), share: z.number() })),
    notRecorded: z.number(),
  }),
});

export const telemetryDetailedResponse = open({
  ok: z.literal(true),
  summary: open({
    projectName: z.string().nullable(),
    tasksTracked: z.number(),
    totalTasksCompleted: z.number(),
    totalDurationMs: z.number(),
    estimated: open({ totalTokens: z.number(), costUsd: z.number() }),
    actual: open({
      turns: z.number(),
      inputTokens: z.number(),
      outputTokens: z.number(),
      cacheReadTokens: z.number(),
      cacheCreationTokens: z.number(),
      thinkingTokens: z.number(),
      spendUsd: z.number().nullable(),
      unpricedRuns: z.number(),
      cacheHitRate: z.number().nullable(),
      cacheSavingsUsd: z.number().nullable(),
    }),
    byModel: z.array(z.unknown()),
    verification: open({ passRate: z.number(), runs: z.number(), passed: z.number() }),
    circuitBreakerTrips: z.number(),
  }),
  taskBreakdowns: z.array(open({ taskId: z.string() })),
});

const explanationSchema = open({
  question: z.string(),
  yesEffect: z.string(),
  noEffect: z.string(),
  yesLabel: z.string(),
  noLabel: z.string(),
  riskLevel: z.string(),
  riskReason: z.string(),
  reversible: z.string(),
  reversibleNote: z.string(),
  advice: z.string(),
  adviceReason: z.string(),
});

const explanationAuthorSchema = open({
  role: z.string(),
  model: z.string().optional(),
  from: z.string(),
  savedAt: z.string(),
});

const explanationItemSchema = open({
  id: z.string(),
  state: z.enum(['current', 'stale', 'none']),
  pending: z.boolean(),
  failure: z.string().nullable(),
  explanation: explanationSchema.nullable(),
  author: explanationAuthorSchema.nullable(),
});

export const explanationsResponse = open({
  ok: z.literal(true),
  kind: z.string(),
  explanations: z.array(explanationItemSchema),
});

export const explanationRequestResponse = open({
  ok: z.literal(true),
  status: z.enum(['current', 'queued', 'running']),
  kind: z.string(),
  id: z.string(),
});

const reportResultSchema = open({ taskId: z.string(), text: z.string(), completedAt: z.string() });

const reportSchema = open({
  title: z.string(),
  from: z.string().nullable(),
  to: z.string().nullable(),
  results: z.array(reportResultSchema),
  quality: open({
    finished: z.number(),
    checked: z.number(),
    passed: z.number(),
    failed: z.number(),
    unchecked: z.number(),
    problems: open({ high: z.number(), medium: z.number(), low: z.number() }),
  }),
  cost: open({ usd: z.number().nullable(), pricedRecords: z.number(), unpricedRecords: z.number() }),
  openRisks: z.array(open({ kind: z.string(), taskId: z.string().nullable(), text: z.string() })),
  missing: z.array(z.string()),
});

export const reportResponse = open({ ok: z.literal(true), report: reportSchema });

const usageCounts = {
  inputTokens: z.number(),
  outputTokens: z.number(),
  estimateUsd: z.number().nullable(),
  unpricedRecords: z.number(),
  records: z.number(),
};

const usageBreakdownSchema = open({
  period: z.string(),
  from: z.string(),
  to: z.string(),
  total: open(usageCounts),
  days: z.array(open({ ...usageCounts, day: z.string() })),
  models: z.array(open({ ...usageCounts, model: z.string().nullable() })),
  roles: z.array(open({ ...usageCounts, role: z.string().nullable() })),
});

export const usageBreakdownResponse = open({ ok: z.literal(true), breakdown: usageBreakdownSchema });

export const STUDIO_API_SCHEMAS = {
  'GET /api/pipeline/version': versionResponse,
  'GET /api/pipeline/explanations': explanationsResponse,
  'POST /api/pipeline/explanations/request': explanationRequestResponse,
  'GET /api/pipeline/report': reportResponse,
  'GET /api/pipeline/session': sessionResponse,
  'GET /api/pipeline/tasks': tasksResponse,
  'GET /api/pipeline/activity': activityResponse,
  'GET /api/pipeline/escalations': escalationsResponse,
  'GET /api/pipeline/attention': attentionResponse,
  'POST /api/pipeline/attention/act': attentionActResponse,
  'GET /api/pipeline/providers': providersResponse,
  'POST /api/pipeline/providers/refresh': providersResponse,
  'POST /api/pipeline/providers/connect': providerConnectResponse,
  'POST /api/pipeline/providers/key': providerKeyResponse,
  'POST /api/pipeline/providers/disconnect': providerDisconnectResponse,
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
  'POST /api/pipeline/worktrees/action': worktreeActionResponse,
  'GET /api/pipeline/agents': agentsResponse,
  'GET /api/pipeline/inbox': inboxResponse,
  'POST /api/pipeline/inbox': inboxSendResponse,
  'POST /api/pipeline/tasks/release': taskReleaseResponse,
  'POST /api/pipeline/triage/evaluate': triageEvaluateResponse,
  'GET /api/pipeline/triage/status': triageStatusResponse,
  'POST /api/pipeline/triage/config': triageConfigResponse,
  'GET /api/pipeline/risk': riskResponse,
  'GET /api/pipeline/status': statusResponse,
  'POST /api/pipeline/style/decide': styleDecideResponse,
  'GET /api/pipeline/digest': digestResponse,
  'POST /api/pipeline/digest/undo': digestUndoResponse,
  'POST /api/pipeline/digest/seen': digestSeenResponse,
  'GET /api/pipeline/benchmarks': benchmarksResponse,
  'GET /api/pipeline/benchmarks/summary': benchmarksSummaryResponse,
  'POST /api/pipeline/benchmarks/run': benchmarksRunResponse,
  'GET /api/pipeline/usage': usageResponse,
  'GET /api/pipeline/usage/breakdown': usageBreakdownResponse,
  'GET /api/pipeline/studio/home/stats': homeStatsResponse,
  'GET /api/pipeline/telemetry/detailed': telemetryDetailedResponse,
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
