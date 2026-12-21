import { z } from 'zod';

/**
 * Versioned contract between Core's loopback Studio API and the Studio host.
 * This file imports only zod so Studio can load it directly (Vite and Node type stripping).
 *
 * Change rules:
 * - Adding an optional field or a route is a MINOR bump.
 * - Removing or renaming a field or a route, or changing a type, is a MAJOR bump.
 */
export const STUDIO_API_VERSION = '1.2.0';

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
