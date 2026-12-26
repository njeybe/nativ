import { assignableRoles } from '../core/roles.js';

export interface ProjectInfo {
  projectName: string;
  projectType: string;
  projectGoal: string;
  runtime: string;
  framework: string;
  databaseOrm: string;
  styling: string;
  testing: string;
  packageManager: string;
  sourceRoot: string;
  architecturePattern: string;
  keyDirectories: string[];
  verificationCommand: string;
  verificationNote?: string;
  repositoryType: string;
  monorepoWorkspaces: string[];
  detectedOrmConfig: string;
  ecosystemManifests: string[];
}

export type SubagentType =
  // Core development & database units
  | 'backend'
  | 'frontend'
  | 'database'
  | 'qa-tester'
  // Specialized functional units
  | 'flutter-developer'
  | 'devops-agent'
  | 'security-auditor'
  | 'db-migration'
  | 'documenter'
  // Compatibility aliases
  | 'database-agent'
  | 'backend-agent'
  | 'frontend-agent'
  | 'qa-agent';

export const SUBAGENT_TYPES: readonly SubagentType[] = assignableRoles() as SubagentType[];

export function isSubagentType(value: string): value is SubagentType {
  return (SUBAGENT_TYPES as readonly string[]).includes(value);
}

export type TaskStatus = 'pending' | 'in_progress' | 'completed' | 'blocked' | 'dropped';

export const TASK_STATUSES: readonly TaskStatus[] = [
  'pending', 'in_progress', 'completed', 'blocked', 'dropped',
];

/** Why and by which plan change a task was dropped. */
export interface TaskDrop {
  reason: string;
  replacedBy?: string;
  changeId: string;
  at: string;
}

export type CheckKind = 'unit' | 'integration' | 'static-config' | 'docs' | 'probe' | 'journey' | 'property';

export type JourneyDriver = 'web' | 'api' | 'cli';

export interface JourneyCheck {
  feature: string;
  driver: JourneyDriver;
}

/** Most generated inputs a property check may ask for. */
export const PROPERTY_RUNS_MAX = 1000000;

export interface PropertyCheck {
  /** Free name of the property tool, for the evidence only. */
  tool?: string;
  /** Generated inputs to ask for; absent means the project minimum. */
  runs?: number;
}

export interface CheckReport {
  format: 'junit' | 'tap';
  /** Report file for junit; tap is read from stdout. */
  path?: string;
}

export interface AcceptanceCheck {
  run: string;
  kind: CheckKind;
  report?: CheckReport;
  files?: string[];
  seed?: boolean;
  journey?: JourneyCheck;
  property?: PropertyCheck;
}

export interface EvidenceEntry {
  check: string;
  tests?: string[];
  regression?: boolean;
}

export interface CriterionRequirement {
  evidence?: EvidenceEntry[];
  tests?: string[];
  kind?: CheckKind;
  review?: string;
  hint?: string;
  /** Feature id from the feature map; for readers, the check decides the proof. */
  feature?: string;
}

export type FeatureReach =
  | { kind: 'web'; path: string }
  | { kind: 'api'; route: string }
  | { kind: 'cli'; command: string };

export interface Feature {
  title?: string;
  code: string[];
  reach: FeatureReach;
}

export interface FeatureMap {
  version: number;
  approvedAt?: string;
  approvedBy?: string;
  features: Record<string, Feature>;
}

/** Which checks prove which criteria; written by the architect through plan commands. */
export interface AcceptanceMap {
  checks: Record<string, AcceptanceCheck>;
  criteria: Record<string, CriterionRequirement>;
}

/** Plain-words outcome of a task; every field is optional and no date is ever computed. */
export interface TaskOutcome {
  title?: string;
  result?: string;
  problem?: string;
  /** A YYYY-MM-DD date the team really gave. */
  expectedAt?: string;
}

export interface MasterPlanTask {
  id: string;
  title: string;
  description: string;
  assignedSubagent: SubagentType;
  dependencies: string[];
  targetFiles: string[];
  status: TaskStatus;
  verificationCommand: string;
  /** Gate time limit in ms (1 000 to 3 600 000); absent uses config or the default. */
  verifyTimeoutMs?: number;
  notes?: string;
  /** Small change added outside the planned milestones (`task add --fast-path`). */
  fastPath?: boolean;
  /** Set by `nativ task quick`; absent for every other task. */
  origin?: 'quick';
  /** Spec anchors, e.g. "ui_specs.md#appointment-list" or "api_contracts.json#/paths/~1appointments". */
  specRefs?: string[];
  /** Names of skills the worker should load for this task. */
  skills?: string[];
  complexity?: TaskComplexity;
  /** What kind of check proves the task; absent means unspecified. */
  verificationKind?: VerificationKind;
  /** What the change means for a release; absent means unknown. */
  changeKind?: ChangeKind;
  /** ISO time the gate passed; absent for tasks completed earlier. */
  completedAt?: string;
  /** Plain-language "done when" lines. */
  acceptanceCriteria?: string[];
  /** What the customer gets, the result and the problem, in everyday words. */
  outcome?: TaskOutcome;
  /** Which checks prove which criteria; absent means no mapping. */
  acceptanceMap?: AcceptanceMap;
  /** Earlier tasks this one fixes, each with why. */
  fixes?: TaskFix[];
  /** Repo-relative test files this task deletes on purpose; the test-integrity check allows only these. */
  retiresTests?: string[];
  /** Set on a task proposed as a refactor of one hotspot file (`plan propose --refactor`). */
  refactor?: TaskRefactor;
  /** Set by `task start` while in_progress: who claimed it (NATIV_AGENT_ID or --agent) and when. */
  claimedBy?: string;
  claimedAt?: string;
  /** Set by `task ask` while the worker waits for an answer; cleared by `task answer`. */
  pendingQuestion?: { id: string; question: string; askedAt: string; askedBy: string };
  /** Human overrides that changed this task: what was bypassed, when, and by whom. */
  overrides?: TaskOverride[];
  /** Set only on dropped tasks. */
  drop?: TaskDrop;
}

export type TaskOverrideAction = 'start --force' | 'complete --no-verify' | 'reclaim --force';

export const TASK_OVERRIDE_ACTIONS: readonly TaskOverrideAction[] = [
  'start --force', 'complete --no-verify', 'reclaim --force',
];

/** What each override lifts; old entries without a `lifted` field show this default. */
export const OVERRIDE_LIFTS: Record<TaskOverrideAction, string> = {
  'start --force': 'the three-attempt block only',
  'complete --no-verify': 'the check',
  'reclaim --force': 'the claim hold',
};

export interface TaskOverride {
  action: TaskOverrideAction;
  at: string;
  by?: string;
  /** What the override lifted; absent on entries written before it was recorded. */
  lifted?: string;
}

function isTaskOverride(v: unknown): boolean {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return false;
  const o = v as Record<string, unknown>;
  return (TASK_OVERRIDE_ACTIONS as readonly unknown[]).includes(o.action) && typeof o.at === 'string' &&
    (o.by === undefined || typeof o.by === 'string') &&
    (o.lifted === undefined || typeof o.lifted === 'string');
}

export type TaskComplexity = 'simple' | 'standard' | 'complex';

export const TASK_COMPLEXITIES: readonly TaskComplexity[] = ['simple', 'standard', 'complex'];

export type VerificationKind = 'unit' | 'integration' | 'static-config' | 'docs' | 'probe' | 'manual';

export const TASK_VERIFICATION_KINDS: readonly VerificationKind[] = [
  'unit', 'integration', 'static-config', 'docs', 'probe', 'manual',
];

export type ChangeKind = 'breaking' | 'feature' | 'fix' | 'internal';

export const CHANGE_KINDS: readonly ChangeKind[] = ['breaking', 'feature', 'fix', 'internal'];

export const CHANGE_KIND_HELP = `One of ${CHANGE_KINDS.join(', ')}`;

/** Names that lift the human gate; a check command must never set them. */
export const CHECK_OVERRIDE_NAMES = /NATIV_(CI_OVERRIDE|HEADLESS_OVERRIDE|HOME\b)/;

/** Lists every structural problem with a task; empty when the task is valid. */
export const FIX_REASONS = ['regression', 'finding', 'gap'] as const;
export type FixReason = (typeof FIX_REASONS)[number];
/** The hotspot file a refactor task works on, with its module when the module map knows it. */
export interface TaskRefactor {
  file: string;
  module?: string;
  /** The plan change that added this task, so a retried approval finds it instead of adding it again. */
  changeId?: string;
}

function isTaskRefactor(value: unknown): boolean {
  if (typeof value !== 'object' || value === null) return false;
  const r = value as Record<string, unknown>;
  return typeof r.file === 'string'
    && (r.module === undefined || typeof r.module === 'string')
    && (r.changeId === undefined || typeof r.changeId === 'string');
}

export interface TaskFix {
  taskId: string;
  reason: FixReason;
}

function isTaskFix(value: unknown): boolean {
  if (typeof value !== 'object' || value === null) return false;
  const fix = value as Record<string, unknown>;
  return typeof fix.taskId === 'string' && (FIX_REASONS as readonly unknown[]).includes(fix.reason);
}

function isPlainObject(value: unknown): boolean {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isAcceptanceMapShape(value: unknown): boolean {
  if (!isPlainObject(value)) return false;
  const map = value as Record<string, unknown>;
  return isPlainObject(map.checks) && isPlainObject(map.criteria);
}

const OUTCOME_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** Shape of a saved task outcome: optional strings and a YYYY-MM-DD expectedAt. */
function validateTaskOutcome(value: unknown): string[] {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return ['"outcome" must be an object'];
  const o = value as Record<string, unknown>;
  const problems: string[] = [];
  for (const field of ['title', 'result', 'problem', 'expectedAt'] as const) {
    if (o[field] !== undefined && typeof o[field] !== 'string') problems.push(`"outcome.${field}" must be a string`);
  }
  if (typeof o.expectedAt === 'string' && !OUTCOME_DATE_RE.test(o.expectedAt)) {
    problems.push('"outcome.expectedAt" must be a YYYY-MM-DD date');
  }
  return problems;
}

export function validateMasterPlanTask(task: unknown): string[] {
  if (!task || typeof task !== 'object' || Array.isArray(task)) return ['task must be an object'];
  const t = task as Record<string, unknown>;
  const label = typeof t.id === 'string' && t.id ? `task "${t.id}"` : 'task';
  const errors: string[] = [];
  const isStringArray = (v: unknown) => Array.isArray(v) && v.every((x) => typeof x === 'string');

  for (const field of ['id', 'title'] as const) {
    if (typeof t[field] !== 'string' || !(t[field] as string).trim()) errors.push(`${label}: "${field}" must be a non-empty string`);
  }
  if (typeof t.description !== 'string') errors.push(`${label}: "description" must be a string`);
  if (typeof t.verificationCommand !== 'string') errors.push(`${label}: "verificationCommand" must be a string`);
  if (typeof t.verificationCommand === 'string' && CHECK_OVERRIDE_NAMES.test(t.verificationCommand)) {
    errors.push(`${label}: "verificationCommand" must not set NATIV_CI_OVERRIDE, NATIV_HEADLESS_OVERRIDE or NATIV_HOME`);
  }
  if (typeof t.assignedSubagent !== 'string' || !isSubagentType(t.assignedSubagent)) {
    errors.push(`${label}: "assignedSubagent" must be one of ${SUBAGENT_TYPES.join(', ')}`);
  }
  if (typeof t.status !== 'string' || !(TASK_STATUSES as readonly string[]).includes(t.status)) {
    errors.push(`${label}: "status" must be one of ${TASK_STATUSES.join(', ')}`);
  }
  if (!isStringArray(t.dependencies)) errors.push(`${label}: "dependencies" must be an array of task IDs`);
  if (!isStringArray(t.targetFiles)) errors.push(`${label}: "targetFiles" must be an array of paths`);
  if (t.notes !== undefined && typeof t.notes !== 'string') errors.push(`${label}: "notes" must be a string`);
  if (t.fastPath !== undefined && typeof t.fastPath !== 'boolean') errors.push(`${label}: "fastPath" must be a boolean`);
  if (t.origin !== undefined && t.origin !== 'quick') errors.push(`${label}: "origin" must be "quick"`);
  for (const field of ['specRefs', 'skills', 'acceptanceCriteria'] as const) {
    if (t[field] !== undefined && !isStringArray(t[field])) errors.push(`${label}: "${field}" must be an array of strings`);
  }
  if (t.acceptanceMap !== undefined && !isAcceptanceMapShape(t.acceptanceMap)) {
    errors.push(`${label}: "acceptanceMap" must be an object with "checks" and "criteria" objects`);
  }
  if (t.fixes !== undefined && !(Array.isArray(t.fixes) && t.fixes.every(isTaskFix))) {
    errors.push(`${label}: "fixes" must be an array of { taskId, reason } entries`);
  }
  if (t.refactor !== undefined && !isTaskRefactor(t.refactor)) {
    errors.push(`${label}: "refactor" must be an object with a "file" path and an optional "module"`);
  }
  if (t.complexity !== undefined && !(TASK_COMPLEXITIES as readonly unknown[]).includes(t.complexity)) {
    errors.push(`${label}: "complexity" must be one of ${TASK_COMPLEXITIES.join(', ')}`);
  }
  if (t.verificationKind !== undefined && !(TASK_VERIFICATION_KINDS as readonly unknown[]).includes(t.verificationKind)) {
    errors.push(`${label}: "verificationKind" must be one of ${TASK_VERIFICATION_KINDS.join(', ')}`);
  }
  if (t.changeKind !== undefined && !(CHANGE_KINDS as readonly unknown[]).includes(t.changeKind)) {
    errors.push(`${label}: "changeKind" must be one of ${CHANGE_KINDS.join(', ')}`);
  }
  if (t.completedAt !== undefined && typeof t.completedAt !== 'string') {
    errors.push(`${label}: "completedAt" must be an ISO string`);
  }
  if (t.overrides !== undefined && !(Array.isArray(t.overrides) && t.overrides.every(isTaskOverride))) {
    errors.push(`${label}: "overrides" must be an array of { action, at, by? } entries`);
  }
  if (t.outcome !== undefined) errors.push(...validateTaskOutcome(t.outcome).map((p) => `${label}: ${p}`));
  errors.push(...validateDrop(t, label));
  return errors;
}

function validateDrop(t: Record<string, unknown>, label: string): string[] {
  if (t.status !== 'dropped') {
    return t.drop === undefined ? [] : [`${label}: "drop" is only allowed on dropped tasks`];
  }
  const d = t.drop as Record<string, unknown> | undefined;
  if (!d || typeof d !== 'object' || typeof d.reason !== 'string' || !d.reason.trim()) {
    return [`${label}: a dropped task needs "drop.reason"`];
  }
  return [];
}

/** What the plan keeps about a milestone whose tasks moved to an archive file. */
export interface MilestoneArchiveInfo {
  summary: string;
  commit: string | null;
  check: string;
  archivedAt: string;
  taskCount: number;
  taskIds: string[];
  /** Ids in taskIds that were dropped; they do not count as done. */
  droppedTaskIds?: string[];
  file: string;
}

export interface MasterPlanMilestone {
  id: string;
  name: string;
  status: 'pending' | 'in_progress' | 'completed';
  tasks: MasterPlanTask[];
  /** True for the milestone that collects fast-path tasks. */
  fastPath?: boolean;
  /** Plain-words name of what the milestone delivers. */
  outcomeName?: string;
  /** Set when the tasks live in an archive file; `tasks` is then empty. */
  archived?: MilestoneArchiveInfo;
}

export interface MasterPlan {
  $schema?: string;
  version: string;
  projectName: string;
  lastUpdated: string;
  overallStatus: 'pending' | 'in_progress' | 'completed';
  activeMilestoneId: string;
  milestones: MasterPlanMilestone[];
  featureMap?: FeatureMap;
}

export const ESCALATION_TYPES = [
  'contract_drift',
  'schema_flaw',
  'missing_credential',
  'dependency_conflict',
  'architectural_ambiguity',
] as const;

export type EscalationType = (typeof ESCALATION_TYPES)[number];

export interface EscalationRecord {
  id: string;
  taskId: string;
  type: EscalationType;
  reportedBy: SubagentType;
  timestamp: string;
  summary: string;
  details?: string;
  affectedContracts: string[];
  recommendedAction?: string;
  /** Who handles it next; a record with no stage counts as architect. */
  stage?: 'pm' | 'architect';
  status: 'pending_review' | 'resolved' | 'dismissed';
  resolutionNotes?: string;
  resolvedAt?: string;
}

export interface EscalationFile {
  $schema?: string;
  version: string;
  projectName: string;
  lastUpdated: string;
  escalations: EscalationRecord[];
}

