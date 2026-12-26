// Checks, ids and routing the add use case uses.
import fs from 'node:fs';
import { checkAcceptanceMap } from '../modules/plan/index.js';
import {
  isDocPath, FIX_REASONS, CHANGE_KINDS, validateMasterPlanTask, resolveTargetPath,
} from '../modules/state/index.js';
import type {
  MasterPlan, MasterPlanMilestone, MasterPlanTask, TaskFix, FixReason, TaskComplexity, VerificationKind,
  SubagentType, ChangeKind, AcceptanceMap, FeatureMap,
} from '../modules/state/index.js';
import { configuredInvocation, cliString, resolveCliInvocation } from '../modules/setup/index.js';
import { archivedTaskIds } from '../modules/gate/index.js';
import type { SizeSuggestion } from '../modules/insights/index.js';
import {
  isRefusal, proposePlanChange, checkOutcomeText, checkExpectedAt, describeOutcomeErrors, outcomeFrom,
} from '../modules/governance/index.js';

export interface AddTaskOptions {
  /** Plain-words customer outcome of the task (--outcome). */
  outcome?: string;
  /** YYYY-MM-DD date the team gave (--expected). */
  expected?: string;
  /** Plain-words name of a new milestone (--milestone-outcome). */
  milestoneOutcome?: string;
  milestone?: string;
  agent?: string;
  verify?: string;
  files?: string | string[];
  description?: string;
  fastPath?: boolean;
  origin?: 'quick';
  deps?: string | string[];
  notes?: string;
  specRefs?: string | string[];
  skills?: string | string[];
  complexity?: string;
  kind?: string;
  accept?: string | string[];
  newMilestone?: string;
  force?: boolean;
  skipPlanCheck?: boolean;
  verifyTimeout?: number;
  fixes?: string | string[];
  retiresTests?: string | string[];
  change?: string;
  /** Map JSON text or a path to a JSON file (CLI), or the map itself (MCP). */
  acceptanceMap?: string | AcceptanceMap;
}

export interface TaskAddResult {
  task: MasterPlanTask;
  milestoneId: string;
  milestoneName: string;
  createdMilestone: boolean;
  reopenedMilestone: boolean;
}

/** What happened to the retired-tests list; the list itself only enters the plan by review. */
export interface RetiresOutcome {
  paths: string[];
  proposalId?: string;
  refusal?: string;
  note: string;
}

export interface AddFailure { ok: false; code: string; message: string }
export type AddResult =
  | { ok: true; result: TaskAddResult; fastPath: boolean; retires?: RetiresOutcome; size?: SizeSuggestion }
  | AddFailure;

const BLOCKED_NOTE = 'Deleting those tests stays blocked until the proposal is approved.';

export const FAST_PATH_MILESTONE_NAME = 'Fast-Path Tasks';
const FIRST_MILESTONE_NAME = 'First milestone';

/** Next `<prefix><n>` after the highest existing number, keeping that ID's zero-padding. */
function nextNumberedId(ids: string[], prefix: string, defaultWidth: number): string {
  const pattern = new RegExp(`^${prefix}(\\d+)$`);
  let max = 0;
  let width = defaultWidth;
  for (const id of ids) {
    const match = pattern.exec(id);
    if (match && Number(match[1]) >= max) {
      max = Number(match[1]);
      width = match[1].length;
    }
  }
  const taken = new Set(ids);
  let n = max + 1;
  let candidate = `${prefix}${String(n).padStart(width, '0')}`;
  while (taken.has(candidate)) candidate = `${prefix}${String(++n).padStart(width, '0')}`;
  return candidate;
}

export function generateNextTaskId(plan: MasterPlan): string {
  const live = plan.milestones.flatMap((m) => m.tasks.map((t) => t.id));
  return nextNumberedId([...live, ...archivedTaskIds(plan)], 'task-', 2);
}

export function generateNextMilestoneId(plan: MasterPlan): string {
  return nextNumberedId(plan.milestones.map((m) => m.id), 'm', 1);
}

function splitList(value: string | string[] | undefined): string[] {
  const items = Array.isArray(value) ? value : value ? [value] : [];
  return items
    .flatMap((item) => item.split(','))
    .map((item) => item.trim())
    .filter(Boolean);
}

/** Parses "task-3:regression" entries; returns the first bad entry as an error. */
function parseFixes(items: string[]): { fixes: TaskFix[]; bad?: string } {
  const fixes: TaskFix[] = [];
  for (const item of items) {
    const [taskId, reason, ...extra] = item.split(':').map((part) => part.trim());
    const valid = taskId && !extra.length && (FIX_REASONS as readonly string[]).includes(reason);
    if (!valid) return { fixes, bad: item };
    fixes.push({ taskId, reason: reason as FixReason });
  }
  return { fixes };
}

const isVerifyTimeout = (ms: number) => Number.isInteger(ms) && ms >= 1_000 && ms <= 3_600_000;

export const failAdd = (code: string, message: string): AddFailure => ({ ok: false, code, message });

/** Default check for a docs task: `nativ check docs` on its markdown files, or '' without any. */
function defaultDocsCheck(targetFiles: string[]): string {
  const docs = targetFiles.filter((f) => /\.md$/i.test(f));
  if (!docs.length) return '';
  const cli = cliString(configuredInvocation(process.cwd()) ?? resolveCliInvocation({}));
  return `${cli} check docs ${docs.join(' ')}`;
}

/** Resolves a milestone by exact ID, exact name, or a unique partial name (all case-insensitive). */
function findMilestone(plan: MasterPlan, query: string): MasterPlanMilestone | MasterPlanMilestone[] | null {
  const q = query.trim().toLowerCase();
  const exact = plan.milestones.find((m) => m.id.toLowerCase() === q || m.name.toLowerCase() === q);
  if (exact) return exact;
  const partial = plan.milestones.filter((m) => m.name.toLowerCase().includes(q));
  if (partial.length === 1) return partial[0];
  return partial.length > 1 ? partial : null;
}

type Picked = { milestone: MasterPlanMilestone; created: boolean } | AddFailure;

/** Routes the task: --new-milestone, --milestone, the fast-path milestone, else the active one. */
export function pickMilestone(plan: MasterPlan, o: AddTaskOptions): Picked {
  const fastPath = o.fastPath === true;
  const newName = o.newMilestone?.trim();
  if (o.newMilestone !== undefined && !newName) {
    return failAdd('INVALID_MILESTONE_NAME', 'A new milestone needs a name');
  }
  if (newName && (o.milestone || fastPath)) {
    return failAdd('CONFLICTING_OPTIONS', '--new-milestone cannot be used with --milestone or --fast-path');
  }
  const stillOpen = plan.milestones.filter((m) => !m.fastPath && m.status !== 'completed');
  if (newName && stillOpen.length && !o.force) {
    const ids = stillOpen.map((m) => m.id).join(', ');
    return failAdd('MILESTONE_STILL_OPEN', `Milestone ${ids} is not completed yet. Finish it first, or pass --force`);
  }
  if (newName) {
    const outcomeName = o.milestoneOutcome?.trim();
    const milestone: MasterPlanMilestone = {
      id: generateNextMilestoneId(plan), name: newName, status: 'in_progress', tasks: [],
      ...(outcomeName ? { outcomeName } : {}),
    };
    plan.milestones.push(milestone);
    // An open active milestone keeps focus; the new one only takes over when none is open.
    const active = plan.milestones.find((m) => m.id === plan.activeMilestoneId);
    const activeOpen = !!active && active.status !== 'completed' && !active.archived;
    if (!activeOpen) {
      plan.activeMilestoneId = milestone.id;
      plan.overallStatus = 'in_progress';
    }
    return { milestone, created: true };
  }
  if (o.milestone) {
    const found = findMilestone(plan, o.milestone);
    if (Array.isArray(found)) {
      const ids = found.map((m) => m.id).join(', ');
      return failAdd('AMBIGUOUS_MILESTONE', `"${o.milestone}" matches several milestones: ${ids}`);
    }
    if (!found) return failAdd('UNKNOWN_MILESTONE', `Milestone "${o.milestone}" not found`);
    return { milestone: found, created: false };
  }
  if (fastPath) {
    const existing = plan.milestones.find((m) => m.fastPath === true && !m.archived);
    if (existing) return { milestone: existing, created: false };
    const milestone: MasterPlanMilestone = {
      id: generateNextMilestoneId(plan), name: FAST_PATH_MILESTONE_NAME, status: 'pending', fastPath: true, tasks: [],
    };
    plan.milestones.push(milestone);
    return { milestone, created: true };
  }
  if (!plan.milestones.length) return pickMilestone(plan, { ...o, newMilestone: FIRST_MILESTONE_NAME });
  const active = plan.milestones.find((m) => m.id === plan.activeMilestoneId);
  const open = plan.milestones.find((m) => m.status !== 'completed');
  const milestone = active && active.status !== 'completed' ? active : open;
  if (!milestone) {
    const how = 'Pass --new-milestone <name> to start a new one (the usual way), '
      + '--milestone <id> to reopen one, or --fast-path';
    return failAdd('NO_OPEN_MILESTONE', `Every milestone is completed. ${how}`);
  }
  return { milestone, created: false };
}

/** Refuses bad outcome text or date before anything is written, naming what to write. */
export function checkAddOutcome(o: AddTaskOptions): AddFailure | null {
  const errors = [
    ...checkOutcomeText('title', o.outcome),
    ...checkExpectedAt(o.expected),
    ...checkOutcomeText('outcomeName', o.milestoneOutcome),
  ];
  if (errors.length) return failAdd('INVALID_OUTCOME', describeOutcomeErrors(errors));
  if (o.milestoneOutcome !== undefined && !o.newMilestone) {
    return failAdd(
      'MILESTONE_OUTCOME_NEEDS_NEW',
      '--milestone-outcome names a new milestone, so it needs --new-milestone',
    );
  }
  return null;
}

type Checked = { deps: string[]; fixes: TaskFix[]; timeout?: number } | AddFailure;

/** Validates timeout, dependencies and fixes against the plan's task ids. */
export function checkLinks(plan: MasterPlan, o: AddTaskOptions): Checked {
  const existingIds = new Set([...plan.milestones.flatMap((m) => m.tasks.map((t) => t.id)), ...archivedTaskIds(plan)]);
  const timeout = o.verifyTimeout;
  if (timeout !== undefined && !isVerifyTimeout(timeout)) {
    return failAdd('INVALID_VERIFY_TIMEOUT', 'The verify timeout must be a whole number of ms from 1000 to 3600000.');
  }
  const deps = [...new Set(splitList(o.deps))];
  const unknownDeps = deps.filter((d) => !existingIds.has(d));
  if (unknownDeps.length) {
    return failAdd('UNKNOWN_DEPENDENCY', `Unknown dependency task ID(s): ${unknownDeps.join(', ')}`);
  }
  const parsed = parseFixes(splitList(o.fixes));
  if (parsed.bad) {
    const use = `<taskId>:<${FIX_REASONS.join('|')}>`;
    return failAdd('INVALID_FIXES', `Bad --fixes "${parsed.bad}". Use ${use}`);
  }
  const unknownFixes = parsed.fixes.filter((f) => !existingIds.has(f.taskId));
  if (unknownFixes.length) {
    return failAdd('UNKNOWN_FIXES_TASK', `Unknown fixes task ID(s): ${unknownFixes.map((f) => f.taskId).join(', ')}`);
  }
  const live = plan.milestones.flatMap((m) => m.tasks);
  const droppedIds = new Set(live.filter((t) => t.status === 'dropped').map((t) => t.id));
  for (const m of plan.milestones) for (const id of m.archived?.droppedTaskIds ?? []) droppedIds.add(id);
  const droppedDeps = deps.filter((d) => droppedIds.has(d));
  if (droppedDeps.length) {
    return failAdd('DROPPED_DEPENDENCY', `Dependency on dropped task(s): ${droppedDeps.join(', ')}`);
  }
  return { deps, fixes: parsed.fixes, timeout };
}

/** Files the retired-tests list as a plan change; the saved task stays whatever happens. */
export function fileRetiresProposal(root: string, taskId: string, paths: string[]): RetiresOutcome | undefined {
  if (!paths.length) return undefined;
  const reason = `${taskId} was added with --retires-tests and needs a review before it can delete tests`;
  const proposal = proposePlanChange(root, { taskId, retiresTests: paths, reason });
  if (isRefusal(proposal)) {
    const note = `The proposal was refused, so the task has no retired tests. ${BLOCKED_NOTE}`;
    return { paths, refusal: proposal.message, note };
  }
  return { paths, proposalId: proposal.id, note: BLOCKED_NOTE };
}

const TS_FILE = /\.(?:ts|tsx|mts|cts)$/i;
const NODE_RUNS_TS = /(?:^|\s)node\s+(?:\S+\s+)*?\S+\.(?:ts|tsx|mts|cts)(?:\s|$)/;
const TS_LOADER = /--import[= ]\S*(?:tsx|ts-node)|--loader|--experimental-strip-types|-r\s+\S*ts-node/;
const BUILDS_OR_TYPECHECKS = /\btsc\b|\bbuild\b|type-?check|vue-tsc|svelte-check|\bnext lint\b/i;

/** True when a backtick or $( sits inside double quotes, where the shell runs it as a command. */
function substitutesInDoubleQuotes(check: string): boolean {
  let quote = '';
  for (let i = 0; i < check.length; i++) {
    const char = check[i];
    if (quote === "'") {
      if (char === "'") quote = '';
      continue;
    }
    if (char === '\\') {
      i++;
      continue;
    }
    if (quote === '"') {
      if (char === '"') quote = '';
      else if (char === '`' || (char === '$' && check[i + 1] === '(')) return true;
      continue;
    }
    if (char === "'" || char === '"') quote = char;
  }
  return false;
}

/** Warnings for a check that cannot work, or cannot catch what the task changes. Advisory only. */
export function checkCannotCatchWarnings(targetFiles: string[], verify: string): string[] {
  const check = verify.trim();
  if (!check) return [];
  const warnings: string[] = [];
  const segments = check.split(/&&|\|\||;|\|/).map((part) => part.trim());
  const bare = segments.find((part) => NODE_RUNS_TS.test(part) && !TS_LOADER.test(part));
  if (bare) {
    warnings.push(`Check runs a TypeScript file with plain node ("${bare}"); add a loader, e.g. node --import tsx.`);
  }
  const changesTs = targetFiles.some((file) => TS_FILE.test(file));
  if (changesTs && !BUILDS_OR_TYPECHECKS.test(check)) {
    warnings.push('Task changes TypeScript but the check neither builds nor type-checks, so a type error would pass.');
  }
  if (substitutesInDoubleQuotes(check)) {
    warnings.push(
      'Check has a backtick or $( inside double quotes, so the shell runs it as a command; ' +
        'use single quotes for literal text.',
    );
  }
  return warnings;
}

export type MapArg = { map: AcceptanceMap } | { error: string };

function parseMapText(text: string, source: string): MapArg {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (err) {
    return { error: `The acceptance map in ${source} is not valid JSON: ${(err as Error).message}` };
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { error: `The acceptance map in ${source} must be a JSON object.` };
  }
  return { map: parsed as AcceptanceMap };
}

/** The map from JSON text, or from the file at that path when the text does not start with `{`. */
export function readAcceptanceMapArg(value: string): MapArg {
  const text = value.trim();
  if (text.startsWith('{')) return parseMapText(text, 'the --acceptance-map value');
  let raw: string;
  try {
    raw = fs.readFileSync(text, 'utf8');
  } catch (err) {
    return { error: `Cannot read the acceptance map file ${text}: ${(err as Error).message}` };
  }
  return parseMapText(raw, text);
}

/** The map for a new task, or the failure naming every problem. */
function mapForTask(
  value: AddTaskOptions['acceptanceMap'], criteria: string[], features?: FeatureMap,
): MapArg | undefined {
  if (value === undefined) return undefined;
  const arg = typeof value === 'string' ? readAcceptanceMapArg(value) : { map: value };
  if ('error' in arg) return arg;
  if (!criteria.length) return { error: 'An acceptance map needs the task to have acceptance criteria (--accept).' };
  const problems = checkAcceptanceMap({ acceptanceCriteria: criteria, acceptanceMap: arg.map }, features);
  return problems.length ? { error: problems.join('; ') } : arg;
}

/** Target files as the plan stores them, or the first one that leaves the project. */
export function storedTargetFiles(root: string, value: string | string[] | undefined): string[] | AddFailure {
  const stored: string[] = [];
  for (const file of splitList(value)) {
    const target = resolveTargetPath(root, file);
    if (!target.ok) return failAdd('INVALID_TARGET_FILE', target.message);
    stored.push(target.path);
  }
  return stored;
}

export function buildTask(
  root: string,
  plan: MasterPlan,
  o: AddTaskOptions,
  agent: SubagentType,
  title: string,
  links: { deps: string[]; fixes: TaskFix[]; timeout?: number },
): { task: MasterPlanTask; retiresTests: string[] } | AddFailure {
  const retiresTests = [...new Set(splitList(o.retiresTests).map((p) => p.replace(/\\/g, '/')))];
  const specRefs = [...new Set(splitList(o.specRefs))];
  const skills = [...new Set(splitList(o.skills))];
  const acceptanceCriteria = (Array.isArray(o.accept) ? o.accept : o.accept ? [o.accept] : [])
    .map((item) => item.trim())
    .filter(Boolean);
  const complexity = o.complexity?.trim().toLowerCase();
  const kind = o.kind?.trim().toLowerCase();
  const changeKind = o.change?.trim().toLowerCase();
  if (changeKind !== undefined && !(CHANGE_KINDS as readonly string[]).includes(changeKind)) {
    return failAdd('INVALID_CHANGE_KIND', `--change must be one of ${CHANGE_KINDS.join(', ')}`);
  }
  const mapped = mapForTask(o.acceptanceMap, acceptanceCriteria, plan.featureMap);
  if (mapped && 'error' in mapped) return failAdd('INVALID_ACCEPTANCE_MAP', mapped.error);
  const notes = (o.notes ?? '').trim();
  if (kind === 'manual' && !notes) {
    return failAdd('MANUAL_NEEDS_NOTES', 'A manual check needs --notes saying what the person must confirm');
  }
  const files = storedTargetFiles(root, o.files);
  if ('ok' in files) return files;
  const badDoc = agent === 'documenter' ? files.find((f) => !isDocPath(f)) : undefined;
  if (badDoc) {
    return failAdd('DOC_TARGET_REQUIRED', `A documenter task may only target docs; "${badDoc}" is not a doc path`);
  }
  const outcome = outcomeFrom({ title: o.outcome?.trim(), expectedAt: o.expected?.trim() });
  let verify = (o.verify ?? '').trim();
  if (kind === 'docs' && !verify) verify = defaultDocsCheck(files);
  const task: MasterPlanTask = {
    id: generateNextTaskId(plan),
    title,
    description: (o.description ?? '').trim(),
    assignedSubagent: agent,
    dependencies: links.deps,
    targetFiles: files,
    status: 'pending',
    verificationCommand: verify,
    notes,
    ...(o.fastPath === true ? { fastPath: true } : {}),
    ...(o.origin === 'quick' ? { origin: 'quick' as const } : {}),
    ...(links.timeout !== undefined ? { verifyTimeoutMs: links.timeout } : {}),
    ...(specRefs.length ? { specRefs } : {}),
    ...(skills.length ? { skills } : {}),
    ...(complexity ? { complexity: complexity as TaskComplexity } : {}),
    ...(kind ? { verificationKind: kind as VerificationKind } : {}),
    ...(changeKind ? { changeKind: changeKind as ChangeKind } : {}),
    ...(links.fixes.length ? { fixes: links.fixes } : {}),
    ...(acceptanceCriteria.length ? { acceptanceCriteria } : {}),
    ...(mapped ? { acceptanceMap: mapped.map } : {}),
    ...(outcome ? { outcome } : {}),
  };
  const problems = validateMasterPlanTask(task);
  if (problems.length) return failAdd('INVALID_TASK', problems.join('; '));
  for (const warning of checkCannotCatchWarnings(files, verify)) console.error(`Warning: ${warning}`);
  return { task, retiresTests };
}

