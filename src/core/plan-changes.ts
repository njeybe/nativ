import fs from 'node:fs';
import {
  isRecognisedTest, isSnapshotFile, resolveState, statePath,
} from '../modules/state/index.js';
import path from 'node:path';
import { withFileLockSync, writeJsonAtomicSync } from './lock-manager.js';
import { planStore } from '../modules/plan/index.js';
import { parseJsonLoose } from './json-loose.js';
import { HIDDEN_AND_NEWLINE } from './hidden-chars.js';
import { resolvePerson } from './identity.js';
import { delegatedPm, humanOnlyRelease, releaseDelegation, resetAttempts } from './attempts.js';
import {
  deciderLabel, deciderVia, personFromBy, proposerFromEnv,
  type DecidedVia, type Decider, type Proposer, type ReviewState,
} from './decider.js';
import {
  checkPlanChange as checkBase, indexPlan, LIVE_PLAN_KEYS, nextTaskId,
} from './plan-change-checks.js';
import { isSettled } from './plan-status.js';
import { recordLedgerSuccess, requestFreshStart } from './task-ledger.js';
import { closeEscalationsForTask } from '../governor/store.js';
import { appendShadow, areaOf, predictDecision, type OwnerItem, type PastDecision } from '../modules/insights/index.js';
import type { AcceptanceMap, ChangeKind, MasterPlan, MasterPlanTask } from '../scanner/types.js';
import type { DigestEntry } from './review-digest.js';

/** nativ · Proposed plan changes in the plan-changes record; only a human decides them.
 * Approval re-checks the live plan under the plan lock before applying. */


const TESTS_PATH = /^tests\/[^/]/;

/** A path that climbs with '..' or starts at a root or a drive, so it may point outside the project. */
const leavesProject = (p: string): boolean =>
  p.split(/[\\/]/).includes('..') || path.posix.isAbsolute(p) || path.win32.isAbsolute(p);

/** Null when a path may be retired: under tests/, a test file, or a stored snapshot. */
function retireRefusal(p: string): string | null {
  if (leavesProject(p)) return `${p} cannot be retired: it must be a relative path inside the project.`;
  if (TESTS_PATH.test(p) || isRecognisedTest(p) || isSnapshotFile(p)) return null;
  return `${p} cannot be retired: it is not a test file nativ recognises.`;
}

function retiresRefusal(plan: MasterPlan, taskId: string, list: string[]): string | null {
  const task = indexPlan(plan).live.get(taskId);
  if (task && isSettled(task)) return `${taskId} is ${task.status}, so its plan can no longer change.`;
  for (const p of list) {
    const refusal = retireRefusal(p);
    if (refusal) return refusal;
  }
  return null;
}

/** A task proposed to join the plan: everything it needs except its id, which approval picks. */
export type TaskDraft = Omit<MasterPlanTask, 'id' | 'status' | 'claimedBy' | 'claimedAt'>;

/** The base checks plus retiresTests: any live task, test paths only. */
export function checkPlanChange(
  plan: MasterPlan, taskId: string, c: PlanChangeBody,
): string | { rewired: Rewire[] } {
  const status = indexPlan(plan).live.get(taskId)?.status;
  if (c.verificationCommand !== undefined && status === 'completed') {
    return `${taskId} is completed, so its verification command can no longer change.`;
  }
  if (c.retiresTests === undefined) return checkBase(plan, taskId, c);
  const refusal = retiresRefusal(plan, taskId, c.retiresTests);
  if (refusal) return refusal;
  const { retiresTests: _kept, ...rest } = c;
  const task = indexPlan(plan).live.get(taskId);
  if (task && !Object.keys(rest).length) return { rewired: [] };
  if (task?.status === 'in_progress') {
    const live = Object.keys(rest).every((k) => LIVE_PLAN_KEYS.includes(k));
    if (!live) return `${taskId} is in progress; only its notes, files and retired tests can change.`;
  }
  return checkBase(plan, taskId, rest);
}
export { editPlanDirect, ownerHeld, type EditPlanInput } from './plan-edit.js';
export { buildRefactorDraft, type RefactorFacts } from './refactor-draft.js';
import { applyChange, buildStoredBody, inEffect } from './plan-edit.js';

export const PLAN_CHANGE_STATUSES = ['proposed', 'approved', 'rejected', 'applied'] as const;
export type PlanChangeStatus = (typeof PLAN_CHANGE_STATUSES)[number];
export type PlanChangeDecision = 'approved' | 'rejected';

export interface PlanChangeBody {
  addDependencies?: string[];
  removeDependencies?: string[];
  addTargetFiles?: string[];
  retiresTests?: string[];
  skills?: string[];
  notes?: string;
  verifyTimeoutMs?: number;
  verificationCommand?: string;
  changeKind?: ChangeKind;
  /** Replaces the whole map. */
  acceptanceMap?: AcceptanceMap;
  release?: true;
  drop?: { reason: string; replacedBy?: string };
  /** Adds one new task to the open milestone; the record's taskId is the id it gets if free. */
  addTask?: TaskDraft;
}

export type PlanChangeRefusalCode =
  | 'CHANGE_NOT_FOUND' | 'CHANGE_ALREADY_DECIDED' | 'CHANGE_EDITED'
  | 'CHANGE_REFUSED' | 'PLAN_CHANGES_UNREADABLE' | 'PLAN_UNREADABLE';

/** Why a propose or decide did nothing; the code is stable, the message is for people. */
export interface PlanChangeRefusal { code: PlanChangeRefusalCode; message: string }

export const refuse = (code: PlanChangeRefusalCode, message: string): PlanChangeRefusal => ({ code, message });

export const isRefusal = (v: unknown): v is PlanChangeRefusal =>
  !!v && typeof v === 'object' && 'code' in v && 'message' in v;

export interface Rewire { taskId: string; from: string; to: string }

export interface PlanChange {
  id: string;
  status: PlanChangeStatus;
  taskId: string;
  change: PlanChangeBody;
  reason: string;
  fromTask?: string;
  proposedBy?: string;
  createdAt: string;
  decidedAt?: string;
  decidedBy?: string;
  decidedVia?: DecidedVia;
  proposer?: Proposer;
  decider?: Decider;
  review?: ReviewState;
  decisionNote?: string;
  effects?: { rewired: Rewire[]; addedTaskId?: string };
}

export interface ProposePlanChangeInput {
  taskId: string;
  addDependencies?: string[];
  removeDependencies?: string[];
  addTargetFiles?: string[];
  retiresTests?: string[];
  skills?: string[];
  notes?: string;
  verifyTimeoutMs?: number;
  verificationCommand?: string;
  changeKind?: string;
  acceptanceMap?: AcceptanceMap;
  release?: boolean;
  drop?: { reason?: string; replacedBy?: string };
  addTask?: TaskDraft;
  reason: string;
  fromTask?: string;
  by?: string;
  /** Stored as the proposer instead of the environment's; only its four id fields are kept. */
  proposer?: Proposer;
}

export const MAX_REASON = 500;
export const MAX_NOTES = 2000;
export const MAX_ID = 64;
export const MAX_PATH = 260;
export const MAX_COMMAND = 2000;
const MAX_PENDING = 50;
export function planChangesPath(root: string): string {
  return statePath(resolveState(root), 'planChanges');
}

export const planPath = (root: string): string => planStore.planStorePath(root);

// Hidden characters become a space; notes keep newlines and drop other hidden ones.
function hiddenReplacement(c: string, keepNewlines: boolean): string {
  if (!keepNewlines) return ' ';
  return c === '\n' ? c : '';
}

export function clean(text: string | undefined, max: number, keepNewlines = false): string | undefined {
  if (typeof text !== 'string') return undefined;
  const t = text.replace(HIDDEN_AND_NEWLINE, (c) => hiddenReplacement(c, keepNewlines)).trim();
  return t ? t.slice(0, max) : undefined;
}

const isIds = (v: unknown): boolean => v === undefined || (Array.isArray(v) && v.every((x) => typeof x === 'string'));

function isPlanChange(r: unknown): r is PlanChange {
  if (!r || typeof r !== 'object') return false;
  const c = r as PlanChange;
  if (typeof c.id !== 'string' || typeof c.taskId !== 'string' || typeof c.reason !== 'string') return false;
  if (!(PLAN_CHANGE_STATUSES as readonly string[]).includes(c.status)) return false;
  const b = c.change;
  if (!b || typeof b !== 'object' || !isIds(b.addDependencies) || !isIds(b.removeDependencies)
    || !isIds(b.addTargetFiles) || !isIds(b.retiresTests)
    || !isIds(b.skills)) return false;
  return !b.drop || typeof b.drop.reason === 'string';
}

interface RawFile { doc: Record<string, unknown>; records: unknown[]; corrupt: boolean }

function readRaw(root: string): RawFile {
  const fresh = (corrupt = false): RawFile => ({ doc: { version: '1.0.0' }, records: [], corrupt });
  let raw: string;
  try {
    raw = fs.readFileSync(planChangesPath(root), 'utf8');
  } catch {
    return fresh();
  }
  if (!raw.trim()) return fresh();
  try {
    const doc = parseJsonLoose<Record<string, unknown>>(raw);
    if (!doc || typeof doc !== 'object' || !Array.isArray(doc.changes)) return fresh(true);
    return { doc, records: doc.changes as unknown[], corrupt: false };
  } catch {
    return fresh(true);
  }
}

export function loadPlanChanges(root: string): { changes: PlanChange[]; unreadable: boolean } {
  const { records, corrupt } = readRaw(root);
  return { changes: records.filter(isPlanChange), unreadable: corrupt };
}

export function listPlanChanges(
  root: string, f: { status?: PlanChangeStatus; taskId?: string } = {},
): PlanChange[] {
  return loadPlanChanges(root).changes.filter(
    (c) => (!f.status || c.status === f.status) && (!f.taskId || c.taskId === f.taskId),
  );
}

/** Runs `fn` under the changes lock; it returns its result and whether the file must be written. */
export function mutateChanges<T>(
  root: string, fn: (records: unknown[]) => [T, boolean],
): T | PlanChangeRefusal {
  const file = planChangesPath(root);
  return withFileLockSync(file, () => {
    const { doc, records, corrupt } = readRaw(root);
    if (corrupt) {
      return refuse(
        'PLAN_CHANGES_UNREADABLE',
        `${path.relative(root, file)} cannot be read, so nothing was changed. Fix or move it.`,
      );
    }
    const [result, write] = fn(records);
    const updatedAt = new Date().toISOString();
    if (write) writeJsonAtomicSync(file, { ...doc, version: '1.0.0', updatedAt, changes: records });
    return result;
  });
}

export function nextId(records: unknown[]): string {
  const max = records.reduce<number>((m, r) => {
    const id = r && typeof r === 'object' ? (r as { id?: unknown }).id : undefined;
    return Math.max(m, Number(typeof id === 'string' ? /^pc-(\d+)$/.exec(id)?.[1] ?? 0 : 0));
  }, 0);
  return `pc-${String(max + 1).padStart(2, '0')}`;
}

/** What the human reviews; a decision applies only if the record still matches it. */
export function changeContent(r: Pick<PlanChange, 'taskId' | 'change' | 'reason'>): string {
  return JSON.stringify([r.taskId, r.change, r.reason]);
}

/** Same dependency, file, release and drop parts; notes count only for a notes-only change. */
function equivalentKey(c: PlanChangeBody): string {
  const sorted = (a?: string[]) => (a ? [...a].sort() : []);
  return JSON.stringify([
    sorted(c.addDependencies), sorted(c.removeDependencies), sorted(c.addTargetFiles),
    c.retiresTests ? sorted(c.retiresTests) : null,
    c.skills ? sorted(c.skills) : null,
    !!c.release, c.verifyTimeoutMs ?? null, c.verificationCommand ?? null, c.changeKind ?? null,
    c.acceptanceMap ?? null,
    c.drop ? [c.drop.reason, c.drop.replacedBy ?? ''] : null,
    c.addTask ?? null,
    Object.keys(c).every((k) => k === 'notes') ? c.notes : null,
  ]);
}

function explicitProposer(p: Proposer): Proposer | undefined {
  return proposerFromEnv({
    NATIV_ROLE: p.role, NATIV_AGENT_ID: p.agentId, NATIV_RUN_ID: p.runId, NATIV_TASK_ID: p.taskId,
  });
}

export function proposePlanChange(root: string, input: ProposePlanChangeInput): PlanChange | PlanChangeRefusal {
  const no = (m: string) => refuse('CHANGE_REFUSED', m);
  const given = clean(input.taskId, MAX_ID);
  const reason = clean(input.reason, MAX_REASON);
  if (!reason) return no('A plan change needs a reason.');
  const change = buildStoredBody(root, input);
  if (isRefusal(change)) return change;
  const plan = readPlan(root);
  if (isRefusal(plan)) return plan;
  const taskId = change.addTask ? nextTaskId(plan) : given;
  if (!taskId) return no('A plan change needs a task id.');
  const missing = change.addTask && missingFileRefusal(root, change.addTask);
  if (missing) return missing;
  const verdict = checkPlanChange(plan, taskId, change);
  if (typeof verdict === 'string') return no(verdict);
  const fromTask = clean(input.fromTask, MAX_ID);
  const proposedBy = clean(input.by ?? process.env.NATIV_AGENT_ID ?? process.env.NATIV_ROLE, MAX_ID);
  const proposer = input.proposer ? explicitProposer(input.proposer) : proposerFromEnv();
  return mutateChanges<PlanChange | PlanChangeRefusal>(root, (records) => {
    const open = records.filter((r): r is PlanChange => isPlanChange(r) && r.status === 'proposed');
    if (open.length >= MAX_PENDING) return [no(`${open.length} plan changes already wait for a decision.`), false];
    const same = equivalentKey(change);
    const file = refactorFile(change);
    const dup = open.find((r) => (r.taskId === taskId && equivalentKey(r.change) === same)
      || (file !== undefined && refactorFile(r.change) === file));
    if (dup) return [no(`An equivalent change is already proposed: ${dup.id}.`), false];
    const item: PlanChange = {
      id: nextId(records), status: 'proposed', taskId, change, reason,
      ...(fromTask ? { fromTask } : {}), ...(proposedBy ? { proposedBy } : {}),
      ...(proposer ? { proposer } : {}),
      createdAt: new Date().toISOString(),
    };
    shadowPredict(root, records, item);
    records.push(item);
    return [item, true];
  });
}

/** The hotspot file a refactor proposal works on. */
const refactorFile = (c: PlanChangeBody): string | undefined => c.addTask?.refactor?.file;

const ownerItem = (c: PlanChange): OwnerItem => ({
  kind: 'plan_change',
  area: areaOf(c.change.addTargetFiles ?? c.change.addTask?.targetFiles),
  proposer: c.proposer?.role ?? c.proposedBy ?? 'unknown',
});

function pastOwnerDecisions(records: unknown[]): PastDecision[] {
  return records.filter(isPlanChange)
    .filter((c) => c.decider?.kind === 'person' && c.status !== 'proposed')
    .map((c) => ({ ...ownerItem(c), decision: c.status === 'rejected' ? 'reject' : 'approve' }));
}

/** Shadow only: logs what the owner is expected to decide; nothing reads it back to act. */
function shadowPredict(root: string, records: unknown[], item: PlanChange): void {
  const owner = ownerItem(item);
  const prediction = predictDecision(owner, pastOwnerDecisions(records));
  appendShadow(root, { type: 'predict', id: item.id, at: item.createdAt, item: owner, prediction });
}

function shadowActual(root: string, r: PlanChange): void {
  if (r.decider?.kind !== 'person') return;
  const actual = r.status === 'rejected' ? 'reject' : 'approve';
  appendShadow(root, { type: 'decide', id: r.id, at: r.decidedAt ?? new Date().toISOString(), actual });
}

export const unreadablePlan = (): PlanChangeRefusal =>
  refuse('PLAN_UNREADABLE', 'The plan (.ai/master_plan.json) cannot be read.');

export function readPlan(root: string): MasterPlan | PlanChangeRefusal {
  const plan = planStore.readPlan(root);
  if (plan && Array.isArray(plan.milestones)) return plan;
  return unreadablePlan();
}

export interface DecideOptions { note?: string; seen?: string; by?: string; via?: 'cli' | 'studio'; decider?: Decider }

/** Approves or rejects a change; returns a refusal or the updated record. */
export function decidePlanChange(
  root: string, id: string, decision: PlanChangeDecision, opts: DecideOptions = {},
): PlanChange | PlanChangeRefusal {
  const result = mutateChanges<PlanChange | PlanChangeRefusal>(root, (records) => {
    const r = records.find((x): x is PlanChange => isPlanChange(x) && x.id === id);
    if (!r) return [refuse('CHANGE_NOT_FOUND', `No plan change ${id}.`), false];
    if (r.status !== 'proposed') return [refuse('CHANGE_ALREADY_DECIDED', `${id} is already ${r.status}.`), false];
    if (opts.seen !== undefined && opts.seen !== changeContent(r)) {
      const edited = `${id} was edited while you were reviewing it. Nothing was decided; look again.`;
      return [refuse('CHANGE_EDITED', edited), false];
    }
    const gate = agentRefusal(root, r, opts.decider);
    if (gate && isRefusal(gate)) return [gate, false];
    if (gate) opts = { ...opts, decider: gate };
    if (decision === 'approved') {
      const refusal = approveInPlan(root, r);
      if (refusal) return [refusal, false];
    }
    stamp(root, r, decision, opts);
    if (decision === 'approved') supersedeOlder(records, r);
    shadowActual(root, r);
    return [r, true];
  });
  if (!isRefusal(result) && result.status === 'approved') afterApprove(root, result);
  return result;
}

// An unreadable reviewer reply is no verdict, so only a re-review may settle these holds.
const RETRY_HOLDS = new Set<string>(['unclear-answer', 'reviewer-failed']);

function heldForOwner(review: ReviewState | undefined, decider: Decider): boolean {
  if (!review?.held) return false;
  const reReview = decider.kind === 'agent' && Boolean(decider.reviewId);
  return !(reReview && RETRY_HOLDS.has(review.reason));
}

/** Held records and attempt-blocked tasks are for a person; a PM under delegation may decide. */
function agentRefusal(
  root: string, r: PlanChange, decider?: Decider,
): PlanChangeRefusal | Decider | null {
  if (!decider || decider.kind === 'person') return null;
  let used: Decider | null = null;
  if (heldForOwner(r.review, decider)) {
    used = delegatedPm(root, 'plan-change', decider);
    if (!used) return refuse('CHANGE_REFUSED', `${r.id} is held for the owner.`);
  }
  const onlyNotes = Object.keys(r.change).every((k) => k === 'notes');
  if (onlyNotes || !humanOnlyRelease(root, r.taskId)) return used;
  const released = releaseDelegation(root, r.taskId) ? delegatedPm(root, 'release-blocked-task', decider) : null;
  if (!released) return refuse('CHANGE_REFUSED', `${r.taskId} used its attempts; only a person may change it.`);
  return released;
}

/** A refactor draft names a file that must exist in the repo. */
function missingFileRefusal(root: string, draft: TaskDraft): PlanChangeRefusal | null {
  const file = draft.refactor?.file;
  if (!file || fs.statSync(path.join(root, file), { throwIfNoEntry: false })?.isFile()) return null;
  return refuse('CHANGE_REFUSED', `${file} does not exist, so no refactor task can be proposed for it.`);
}

/** The live task an earlier approval of this change already added. */
function taskAddedBy(plan: MasterPlan, changeId: string): MasterPlanTask | undefined {
  return plan.milestones.flatMap((m) => m.tasks).find((t) => t.refactor?.changeId === changeId);
}

/** Adds the task to the open milestone under the plan lock; applyChange picks its final id. */
function addTaskInPlan(root: string, r: PlanChange): PlanChangeRefusal | null {
  const missing = r.change.addTask && missingFileRefusal(root, r.change.addTask);
  if (missing) return missing;
  const out = planStore.editSync(root, (plan, ctx) => {
    const added = taskAddedBy(plan, r.id);
    if (added) {
      ctx.abort();
      r.effects = { rewired: [], addedTaskId: added.id };
      return { refusal: null };
    }
    const verdict = checkPlanChange(plan, r.taskId, r.change);
    if (typeof verdict === 'string') {
      ctx.abort();
      return { refusal: refuse('CHANGE_REFUSED', verdict) };
    }
    applyChange(plan, r, verdict.rewired);
    return { refusal: null };
  });
  return out ? out.refusal : unreadablePlan();
}

function approveInPlan(root: string, r: PlanChange): PlanChangeRefusal | null {
  if (r.change.addTask) return addTaskInPlan(root, r);
  const out = planStore.editSync(root, (plan, ctx) => {
    const task = indexPlan(plan).live.get(r.taskId);
    if (inEffect(task, r)) {
      ctx.abort();
      return { refusal: null };
    }
    const verdict = checkPlanChange(plan, r.taskId, r.change);
    if (typeof verdict === 'string') {
      ctx.abort();
      return { refusal: refuse('CHANGE_REFUSED', verdict) };
    }
    applyChange(plan, r, verdict.rewired);
    if (r.change.drop) r.effects = { rewired: verdict.rewired };
    return { refusal: null };
  });
  return out ? out.refusal : unreadablePlan();
}

function stamp(root: string, r: PlanChange, decision: PlanChangeDecision, opts: DecideOptions): void {
  r.status = decision;
  r.decidedAt = new Date().toISOString();
  const given = opts.decider ?? personFromBy(opts.by, opts.via);
  const who: Decider = given ?? { kind: 'person', name: resolvePerson(root) ?? undefined, via: opts.via ?? 'cli' };
  const by = who.kind === 'person' && !who.name ? undefined : clean(deciderLabel(who), MAX_ID);
  r.decider = who;
  if (by) r.decidedBy = by;
  if (opts.via || opts.decider) r.decidedVia = deciderVia(who);
  const note = clean(opts.note, MAX_REASON);
  if (note) r.decisionNote = note;
}

/** Closes the task's older proposed changes: the applied one replaces them. */
export function supersedeOlder(records: unknown[], applied: PlanChange): void {
  const at = records.indexOf(applied);
  const decidedAt = new Date().toISOString();
  records.slice(0, at < 0 ? records.length : at).filter(isPlanChange).forEach((old) => {
    if (old.taskId !== applied.taskId || old.status !== 'proposed') return;
    old.status = 'rejected';
    old.decidedAt = decidedAt;
    old.decisionNote = `superseded by ${applied.id}`;
  });
}

const delegated = (r: PlanChange): boolean =>
  r.decider?.kind === 'agent' && Boolean(r.decider.delegationId);

/** Side effects outside the plan, run after both locks are released. */
function afterApprove(root: string, r: PlanChange): void {
  if (r.change.release) recordLedgerSuccess(root, r.taskId);
  if (r.change.release) requestFreshStart(root, r.taskId);
  // A person's release or a delegated PM release clears the gate attempts; other agents keep the count.
  if (r.change.release && (r.decider?.kind === 'person' || delegated(r))) resetAttempts(root, r.taskId);
  if (r.change.drop) closeEscalationsForTask(root, r.taskId, `Closed: task dropped by ${r.id}`);
  if (r.change.release) closeEscalationsForTask(root, r.taskId, `Closed: task released by ${r.id}`);
}

type Json = Record<string, any>;

export interface PlanChangeUndo {
  revertPlan: (plan: MasterPlan, rec: Json, before: Json) => string | null;
  reopen: (rec: Json) => void;
}

/** Review undo of a decided change: reverts the plan through its owner, then reopens the record. */
export function undoPlanChange(
  root: string, entry: DigestEntry, before: Json, how: PlanChangeUndo,
): string | null {
  const file = planChangesPath(root);
  return withFileLockSync(file, () => {
    const { doc, records, corrupt } = readRaw(root);
    if (corrupt || !fs.existsSync(file)) return `${path.basename(file)} cannot be read, so nothing was changed.`;
    const rec = (records as Json[]).find((r) => r && r.id === entry.ref);
    if (!rec) return `Plan change ${entry.ref} no longer exists.`;
    if (rec.status !== entry.decision) return `${entry.ref} is ${rec.status} now, not ${entry.decision}.`;
    if (rec.status === 'approved' || rec.status === 'applied') {
      const refusal = planStore.undo(root, (plan) => (rec.change.addTask
        ? removeAddedTask(plan, rec) : how.revertPlan(plan, rec, before)));
      if (refusal) return refusal;
    }
    how.reopen(rec);
    writeJsonAtomicSync(file, { ...doc, updatedAt: new Date().toISOString() });
    return null;
  });
}

/** Undo of an added task: removes it again while nothing has started or depends on it. */
function removeAddedTask(plan: MasterPlan, rec: Json): string | null {
  const id: string | undefined = rec.effects?.addedTaskId;
  const milestone = plan.milestones.find((m) => m.tasks.some((t) => t.id === id));
  const task = milestone?.tasks.find((t) => t.id === id);
  if (!milestone || !task) return `${id ?? rec.taskId} is not in the plan, so this cannot be undone.`;
  if (task.status !== 'pending') return `${task.id} is ${task.status}, so this cannot be undone.`;
  const dependents = plan.milestones.flatMap((m) => m.tasks).filter((t) => t.dependencies.includes(task.id));
  if (dependents.length) return `${task.id} now has dependents, so this cannot be undone.`;
  milestone.tasks = milestone.tasks.filter((t) => t !== task);
  return null;
}
