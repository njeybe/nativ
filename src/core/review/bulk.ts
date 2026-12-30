import fs from 'node:fs';
import { resolveState, statePath } from '../../modules/state/index.js';
import path from 'node:path';
import { PlanSaveError, withFileLockSync, writeJsonAtomicSync } from '../lock-manager.js';
import { parseJsonLoose } from '../json-loose.js';
import { resolvePerson } from '../identity.js';
import { decideLearning, listLearnings, type Learning } from '../learnings.js';
import { approvalBaseline, baselineReader, type BaselineReader } from '../lesson-history.js';
import { decidePlanChange, isRefusal, listPlanChanges, type PlanChange } from '../plan-changes.js';
import {
  appendDigest, listDigest, markSeen, type DigestEntry, type DigestResult,
} from '../review-digest.js';
import { undoDigestEntry } from './undo.js';
import { planStore } from '../../modules/plan/index.js';
import type { Decider } from '../decider.js';

/**
 * nativ · Bulk review (design/studio-mission-control.md#bulk-review). Only low-risk items go in a
 * batch; each is approved through its own decision path, and the batch can be undone for 10 minutes.
 */

export const BULK_UNDO_MS = 10 * 60 * 1000;
// A change with an acceptanceMap is never low risk: only dependencies and notes qualify.
const LOW_RISK_CHANGE_KEYS = ['addDependencies', 'removeDependencies', 'notes'];

export interface BulkItem { kind: 'lesson' | 'plan_change'; ref: string; digestId: string }
export interface BulkBatch { id: string; at: string; by?: string; items: BulkItem[]; undoneAt?: string }
export interface BulkSkip { kind: string; ref: string; reason: string }
export interface BulkApproval { batch: BulkBatch | null; seenDigest: number; skipped: BulkSkip[] }
export interface BulkUndo { undone: string[]; failed: BulkSkip[] }
export interface BulkOptions { by?: string; now?: () => number }

type Json = Record<string, any>;

/** A plan change that only edits dependencies or replaces notes, and is not held. */
export function isLowRiskChange(c: PlanChange): boolean {
  if (c.status !== 'proposed' || c.review?.held) return false;
  const keys = Object.keys(c.change);
  return keys.length > 0 && keys.every((k) => LOW_RISK_CHANGE_KEYS.includes(k));
}

export function isLowRiskLesson(l: Learning): boolean {
  if (l.rule) return false;
  return l.status === 'proposed' && !l.review?.held;
}

/** Items a bulk approval would take, so the UI can show the count first. */
export function lowRiskItems(root: string): { lessons: Learning[]; changes: PlanChange[] } {
  return {
    lessons: listLearnings(root, { status: 'proposed' }).filter(isLowRiskLesson),
    changes: listPlanChanges(root, { status: 'proposed' }).filter(isLowRiskChange),
  };
}

const bulkFile = (root: string): string => statePath(resolveState(root), 'reviewBulk');

function readBatches(file: string): BulkBatch[] {
  if (!fs.existsSync(file)) return [];
  const doc = parseJsonLoose<{ batches?: BulkBatch[] }>(fs.readFileSync(file, 'utf8'));
  if (!doc || !Array.isArray(doc.batches)) throw new Error(`${path.basename(file)} cannot be read.`);
  return doc.batches;
}

function editBatches<T>(root: string, fn: (batches: BulkBatch[]) => T): T {
  const file = bulkFile(root);
  return withFileLockSync(file, () => {
    const batches = readBatches(file);
    const out = fn(batches);
    const updatedAt = new Date().toISOString();
    writeJsonAtomicSync(file, { version: '1.0.0', updatedAt, batches });
    return out;
  });
}

function nextBatchId(batches: BulkBatch[]): string {
  const max = batches.reduce((m, b) => Math.max(m, Number(/^rb-(\d+)$/.exec(b.id)?.[1] ?? 0)), 0);
  return `rb-${String(max + 1).padStart(3, '0')}`;
}

function personFor(root: string, by?: string): Decider {
  return { kind: 'person', name: by ?? resolvePerson(root) ?? undefined, via: 'studio' };
}

function digestFor(
  root: string, item: Omit<BulkItem, 'digestId'>, summary: string, d: Decider, before: Json,
  taskId?: string,
): string | undefined {
  const res = appendDigest(root, {
    kind: item.kind, ref: item.ref, taskId, summary, decision: 'approved', decider: d,
    reason: 'fits', undo: { before },
  });
  return res.ok ? res.value.id : undefined;
}

const NO_DIGEST = 'The digest entry could not be written.';

function approveLesson(
  root: string, l: Learning, d: Decider, readBaseline: BaselineReader,
): BulkItem | string {
  const baseline = approvalBaseline(l, readBaseline);
  const res = decideLearning(root, l.id, 'approved', undefined, undefined, undefined, d, baseline);
  if (typeof res === 'string') return res;
  const item = { kind: 'lesson' as const, ref: l.id };
  const digestId = digestFor(root, item, `Approved lesson: ${l.insight}`, d, {});
  return digestId ? { ...item, digestId } : NO_DIGEST;
}

/** What undo restores for a plan change; read before the change is applied. */
function planBefore(root: string, c: PlanChange): Json {
  const plan = planStore.readPlan(root) as Json;
  if (!plan) throw new Error('The plan cannot be read.');
  const task = plan?.milestones?.flatMap((m: Json) => m.tasks).find((t: Json) => t.id === c.taskId);
  if (!task) return {};
  const before: Json = {
    status: task.status, targetFiles: [...task.targetFiles], dependencies: [...task.dependencies],
  };
  if (typeof task.notes === 'string') before.notes = task.notes;
  if (task.retiresTests) before.retiresTests = [...task.retiresTests];
  if (task.acceptanceMap) before.acceptanceMap = structuredClone(task.acceptanceMap);
  return before;
}

function approveChange(root: string, c: PlanChange, d: Decider): BulkItem | string {
  const before = planBefore(root, c);
  let res: ReturnType<typeof decidePlanChange>;
  try {
    res = decidePlanChange(root, c.id, 'approved', { decider: d });
  } catch (err) {
    if (!(err instanceof PlanSaveError)) throw err;
    return err.message;
  }
  if (isRefusal(res)) return res.message;
  const item = { kind: 'plan_change' as const, ref: c.id };
  const summary = `Approved: ${c.taskId} (${Object.keys(c.change).join(', ')})`;
  const digestId = digestFor(root, item, summary, d, before, c.taskId);
  return digestId ? { ...item, digestId } : NO_DIGEST;
}

/** Approves every low-risk item (or only the ids given) and records one undoable batch. */
export function bulkApprove(root: string, ids?: string[], opts: BulkOptions = {}): BulkApproval {
  const d = personFor(root, opts.by);
  const readBaseline = baselineReader(root);
  const { lessons, changes } = lowRiskItems(root);
  const want = (id: string): boolean => !ids || ids.includes(id);
  const items: BulkItem[] = [];
  const skipped: BulkSkip[] = [];
  const take = (kind: string, ref: string, out: BulkItem | string): void => {
    if (typeof out === 'string') skipped.push({ kind, ref, reason: out });
    else items.push(out);
  };
  for (const l of lessons.filter((x) => want(x.id))) {
    take('lesson', l.id, approveLesson(root, l, d, readBaseline));
  }
  for (const c of changes.filter((x) => want(x.id))) take('plan_change', c.id, approveChange(root, c, d));
  // Digest entries only get marked read; that is not undone with the batch.
  const unread = listDigest(root, { unread: true });
  const seenDigest = unread.ok ? unread.value.entries.length : 0;
  if (seenDigest > 0) markSeen(root, 'all', opts.by);
  if (items.length === 0) return { batch: null, seenDigest, skipped };
  const at = new Date((opts.now ?? Date.now)()).toISOString();
  const batch = editBatches(root, (batches) => {
    const b: BulkBatch = { id: nextBatchId(batches), at, items };
    if (opts.by) b.by = opts.by;
    batches.push(b);
    return b;
  });
  return { batch, seenDigest, skipped };
}

/** A plan that cannot be saved fails only this item's undo, reported like a refusal. */
function undoItem(root: string, digestId: string, by?: string): DigestResult<DigestEntry> {
  try {
    return undoDigestEntry(root, digestId, by);
  } catch (err) {
    if (!(err instanceof PlanSaveError)) throw err;
    return { ok: false, code: 'PLAN_NOT_SAVED', error: err.message };
  }
}

/** Reverts every item of a batch through the digest undo; refused after 10 minutes. */
export function bulkUndo(root: string, batchId: string, opts: BulkOptions = {}): DigestResult<BulkUndo> {
  const now = opts.now ?? Date.now;
  const batch = readBatches(bulkFile(root)).find((b) => b.id === batchId);
  if (!batch) return { ok: false, code: 'BATCH_NOT_FOUND', error: `No bulk batch ${batchId}.` };
  if (batch.undoneAt) return { ok: false, code: 'UNDO_DONE', error: `${batchId} was already undone.` };
  if (now() - Date.parse(batch.at) > BULK_UNDO_MS) {
    return { ok: false, code: 'UNDO_EXPIRED', error: `${batchId} can only be undone for 10 minutes.` };
  }
  const undone: string[] = [];
  const failed: BulkSkip[] = [];
  for (const item of [...batch.items].reverse()) {
    const res = undoItem(root, item.digestId, opts.by);
    if (res.ok) undone.push(item.ref);
    else failed.push({ kind: item.kind, ref: item.ref, reason: res.error });
  }
  const undoneAt = new Date(now()).toISOString();
  editBatches(root, (batches) => {
    const b = batches.find((x) => x.id === batchId);
    if (b && failed.length === 0) b.undoneAt = undoneAt;
  });
  return { ok: true, value: { undone, failed } };
}
