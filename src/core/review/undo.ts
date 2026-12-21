import fs from 'node:fs';
import { resolveState, statePath } from '../../modules/state/index.js';
import path from 'node:path';
import { withFileLockSync, writeJsonAtomicSync } from '../lock-manager.js';
import { planStore } from '../../modules/plan/index.js';
import { undoLesson } from '../../modules/learning/index.js';
import { undoEscalation } from '../../modules/governance/escalation-store.js';
import { parseJsonLoose } from '../json-loose.js';
import { resolvePerson } from '../identity.js';
import { isSettled, settleMilestone } from '../plan-status.js';
import { indexPlan } from '../plan-change-checks.js';
import { appendEvent } from '../activity/event-log.js';
import { EVENT_LOG_VERSION } from '../activity/event-types.js';
import { getDigestEntry, markUndone, type DigestEntry, type DigestResult } from '../review-digest.js';
import type { ReviewState } from '../decider.js';
import { planChange } from './undo-plan.js';
import { listPlanChanges } from '../plan-changes.js';
import { restoreKinds, type ArchiveUpdater } from '../release-classify.js';
import type { MasterPlan, MasterPlanTask } from '../../scanner/types.js';

/**
 * nativ · Undo of digest entries (design/agent-approvals.md#undo). Lock order: record store, plan,
 * digest. Undoers return a refusal sentence, or null when applied. Shapes: see the deciders.
 */

export type Json = Record<string, any>;
type Undoer = (root: string, entry: DigestEntry, before: Json) => string | null;

const OWNER_NOTE = 'Undone by the owner from the review digest';

export const planFile = (root: string): string => planStore.planStorePath(root);
export const aiFile = (root: string, name: string): string => path.join(resolveState(root).stateDir, name);

function heldReview(prev?: ReviewState): ReviewState {
  const at = new Date().toISOString();
  const base = prev ?? { id: 'undo', at, role: 'owner', model: 'none', verdict: 'human' as const };
  return { ...base, reason: 'undone', held: true };
}

export function readDoc(file: string): Json | null {
  try {
    const doc = parseJsonLoose<Json>(fs.readFileSync(file, 'utf8'));
    return doc && typeof doc === 'object' ? doc : null;
  } catch {
    return null;
  }
}

/** Edits the array under `key` while holding the file lock; fn may return a refusal. */
export function editRecords(file: string, key: string, fn: (records: Json[]) => string | null): string | null {
  const name = path.basename(file);
  return withFileLockSync(file, () => {
    const doc = readDoc(file);
    if (!doc || !Array.isArray(doc[key])) return `${name} cannot be read, so nothing was changed.`;
    const refusal = fn(doc[key]);
    if (refusal) return refusal;
    writeJsonAtomicSync(file, { ...doc, updatedAt: new Date().toISOString() });
    return null;
  });
}

// The plan owner applies the revert under its lock.
export function editPlan(root: string, fn: (plan: MasterPlan) => string | null): string | null {
  return planStore.undo(root, fn);
}

export function backToProposed(rec: Json): void {
  rec.status = 'proposed';
  for (const k of ['decidedAt', 'decidedBy', 'decidedVia', 'decider', 'decisionNote', 'effects']) delete rec[k];
  rec.review = heldReview(rec.review);
}

function lesson(root: string, entry: DigestEntry): string | null {
  return undoLesson(root, entry.ref, String(entry.decision), backToProposed);
}

function style(root: string, entry: DigestEntry, before: Json): string | null {
  const reset = (rec: Json): void => {
    rec.status = 'pending';
    rec.decidedAt = null;
    for (const k of ['decidedBy', 'decider']) delete rec[k];
    rec.review = heldReview(rec.review);
  };
  return registry.style!(root, entry.ref, before.applied, reset);
}

/** Child of a contract node by key, or by name/path/id inside an array. */
export function childOf(node: any, key: string): any {
  if (Array.isArray(node)) return node.find((i) => [i?.name, i?.path, i?.id].includes(key));
  if (node && typeof node === 'object') return node[key];
  return undefined;
}

/** Refusal when a patched contract value no longer matches what the patch applied. */
export function contractDrift(root: string, before: Json): string | null {
  if (!('applied' in before) || typeof before.path !== 'string') return null;
  const name = before.target === 'db_schema' ? 'dbSchema' : 'apiContracts';
  const doc = readDoc(statePath(resolveState(root), name));
  if (!doc) return `${before.target}.json cannot be read, so nothing was changed.`;
  const now = before.path.split('.').reduce<any>((o: any, k: string) => childOf(o, k), doc);
  if (JSON.stringify(now) === JSON.stringify(before.applied)) return null;
  return `${before.path} in ${before.target} changed since the patch was applied.`;
}

function blockTask(root: string, taskId: string | undefined): string | null {
  if (!taskId) return null;
  return editPlan(root, (plan) => {
    const task = indexPlan(plan).live.get(taskId);
    if (task?.status === 'pending') task.status = 'blocked';
    return null;
  });
}

function taskBusy(root: string, taskId: string | undefined): string | null {
  const plan: Json | null = taskId ? planStore.readPlan(root) : null;
  const tasks: MasterPlanTask[] = plan?.milestones?.flatMap((m: Json) => m.tasks) ?? [];
  const task = tasks.find((t) => t.id === taskId);
  if (task && ['in_progress', 'completed'].includes(task.status)) return `${taskId} is ${task.status}.`;
  return null;
}

function escalation(root: string, entry: DigestEntry, before: Json): string | null {
  const plain = before.target === undefined && before.path === undefined;
  if (!plain && (!['db_schema', 'api_contracts'].includes(before.target) || typeof before.path !== 'string')) {
    return 'This entry does not say which contract value to restore.';
  }
  if (before.op === 'RENAME') return 'A renamed contract value cannot be undone here.';
  return undoEscalation(root, entry.ref, (rec) => {
    const busy = taskBusy(root, rec.taskId);
    if (busy) return busy;
    const refusal = plain ? null : registry.contract!(root, before);
    if (refusal) return refusal;
    rec.status = 'pending_review';
    for (const k of ['resolutionNotes', 'resolvedAt']) delete rec[k];
    return blockTask(root, rec.taskId);
  });
}

function taskAdd(root: string, entry: DigestEntry): string | null {
  return editPlan(root, (plan) => {
    const task = indexPlan(plan).live.get(entry.ref);
    if (!task) return `${entry.ref} is no longer in the plan.`;
    if (task.status !== 'pending') return `${entry.ref} is ${task.status}, not pending.`;
    task.status = 'dropped';
    task.drop = { reason: OWNER_NOTE, changeId: entry.id, at: new Date().toISOString() };
    const m = plan.milestones.find((x) => x.tasks.some((t) => t.id === task.id))!;
    if (m.status !== 'completed' && m.tasks.every(isSettled)) settleMilestone(plan, m);
    return null;
  });
}

export type StyleUndoer = (
  root: string, rule: string, applied: string | undefined, reset: (rec: Json) => void,
) => string | null;
export type ContractUndoer = (root: string, before: Json) => string | null;
interface Registry { style?: StyleUndoer; contract?: ContractUndoer; archive?: ArchiveUpdater }

// The contracts part registers these, so core never imports it.
const registry: Registry = {};

export function registerUndoer<K extends keyof Registry>(kind: K, fn: NonNullable<Registry[K]>): void {
  registry[kind] = fn;
}

function neededUndoer(entry: DigestEntry, before: Json): keyof Registry | null {
  if (entry.kind === 'style') return 'style';
  const plain = before.target === undefined && before.path === undefined;
  if (entry.kind === 'escalation' && !plain) return 'contract';
  return null;
}

function classifyUndo(root: string, before: Json): string | null {
  if (!registry.archive) return 'Undoing a release classify needs the archive writer registered.';
  return restoreKinds(root, before.changes ?? [], registry.archive);
}

const sameMap = (a: unknown, b: unknown): boolean => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/** The acceptance map a decided change set, or undefined when it set none. */
function mapSetBy(root: string, entry: DigestEntry): unknown {
  if (entry.decision !== 'approved' && entry.decision !== 'applied') return undefined;
  return listPlanChanges(root).find((c) => c.id === entry.ref)?.change.acceptanceMap;
}

function mapStale(plan: MasterPlan, taskId: string, set: unknown): string | null {
  const task = indexPlan(plan).live.get(taskId);
  if (!task) return `No task ${taskId}.`;
  if (task.status === 'completed') return `${taskId} is completed, so its acceptance map cannot change back.`;
  return sameMap(task.acceptanceMap, set) ? null : `The acceptance map of ${taskId} changed since.`;
}

/** The plan-change undo plus the old acceptance map, which the plan-change undoer does not restore. */
function planChangeWithMap(root: string, entry: DigestEntry, before: Json): string | null {
  const set = mapSetBy(root, entry);
  if (set === undefined) return planChange(root, entry, before);
  const taskId = entry.taskId ?? '';
  const plan = planStore.readPlan(root);
  const stale = plan ? mapStale(plan, taskId, set) : 'The plan cannot be read.';
  if (stale) return stale;
  const refusal = planChange(root, entry, before);
  if (refusal) return refusal;
  return editPlan(root, (live) => {
    const again = mapStale(live, taskId, set);
    if (again) return again;
    const task = indexPlan(live).live.get(taskId)!;
    if (before.acceptanceMap) task.acceptanceMap = before.acceptanceMap;
    else delete task.acceptanceMap;
    return null;
  });
}

const UNDOERS: Record<DigestEntry['kind'], Undoer> = {
  lesson: (r, e) => lesson(r, e),
  plan_change: (r, e, b) => (b.op === 'release-classify' ? classifyUndo(r, b) : planChangeWithMap(r, e, b)),
  style,
  escalation,
  task_add: (r, e) => taskAdd(r, e),
};

function fail(code: string, error: string): DigestResult<never> {
  return { ok: false, code, error };
}

function logUndo(root: string, entry: DigestEntry): void {
  appendEvent(root, {
    v: EVENT_LOG_VERSION, at: new Date().toISOString(), src: 'cli', lane: { id: 'digest' },
    ...(entry.taskId ? { task: { id: entry.taskId, via: 'command' as const } } : {}),
    kind: 'decision',
    data: { action: 'undo', kind: entry.kind, ref: entry.ref, deciderKind: 'person' },
  });
}

/** Restores the record behind a digest entry; a refusal changes nothing. */
export function undoDigestEntry(root: string, id: string, by?: string): DigestResult<DigestEntry> {
  const found = getDigestEntry(root, id);
  if (!found.ok) return found;
  const entry = found.value;
  if (!entry) return fail('DIGEST_NOT_FOUND', `No digest entry ${id}.`);
  if (entry.undo.status === 'undone') return fail('UNDO_DONE', `${id} was already undone.`);
  if (entry.undo.status !== 'available') return fail('UNDO_UNAVAILABLE', `${id} can no longer be undone.`);
  const before = (entry.undo.before ?? {}) as Json;
  const needed = neededUndoer(entry, before);
  const drift = needed === 'contract' ? contractDrift(root, before) : null;
  if (drift) return fail('UNDO_REFUSED', drift);
  if (needed && !registry[needed]) {
    return fail('UNDO_UNAVAILABLE', `${id} needs the contracts part to be undone.`);
  }
  const refusal = UNDOERS[entry.kind](root, entry, before);
  if (refusal) return fail('UNDO_REFUSED', refusal);
  const marked = markUndone(root, id, by ?? resolvePerson(root));
  if (!marked.ok) return marked;
  logUndo(root, entry);
  return { ok: true, value: marked.value ?? entry };
}
