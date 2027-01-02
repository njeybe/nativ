// Records of merges into a receiving branch: what joined, where it started, and what clashed.
import fs from 'node:fs';
import { execText, resolveState, statePath, writeJsonAtomicSync } from '../../modules/state/index.js';

export interface MergeCheck {
  command: string;
  taskId?: string;
  ok: boolean;
}

export interface MergeRecord {
  at: string; // when the record was written
  taskId: string; // the task whose work was merged
  branch: string; // the task's agent branch
  base: string; // commit the task's worktree started from
  target: string; // commit of the receiving branch before the merge
  commit: string; // the commit that was checked or merged
  outcome: 'merged' | 'clash';
  command: string; // the task's own check, for merges that come later
  verifyTimeoutMs?: number; // time limit of that check, in milliseconds
  checks?: MergeCheck[]; // only when a combined check ran
  clash?: string; // what it clashed with
}

const FILE_VERSION = 1;
const KEEP_NEWEST = 500;
// Room for a long commit range; a longer list fails with an error, never a partial set.
const REV_LIST_BUFFER = 64 * 1024 * 1024;

export function mergesPath(root: string): string {
  return statePath(resolveState(root), 'merges');
}

// A damaged file throws instead of reading as empty, so the next write cannot drop its records.
function readMerges(file: string): MergeRecord[] {
  if (!fs.existsSync(file)) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (err) {
    throw new Error(`${file} is not valid JSON (${(err as Error).message}); fix or delete it, then retry.`);
  }
  const merges = (parsed as { merges?: unknown } | null)?.merges;
  if (!Array.isArray(merges)) throw new Error(`${file} has no merges list; fix or delete it, then retry.`);
  return merges as MergeRecord[];
}

export function loadMerges(root: string): MergeRecord[] {
  return readMerges(mergesPath(root));
}

// Callers hold the merge lock, so this read and write need no file lock of their own.
export function addMerge(root: string, record: MergeRecord): void {
  const file = mergesPath(root);
  const merges = [...readMerges(file), record].slice(-KEEP_NEWEST);
  writeJsonAtomicSync(file, { v: FILE_VERSION, merges });
}

// Commits reachable from target but not from base; a failed git call throws, so it never reads as none.
function commitsBetween(root: string, base: string, target: string): Set<string> {
  const range = `${base}..${target}`;
  const out = execText('git', ['rev-list', range], { cwd: root, maxBuffer: REV_LIST_BUFFER });
  return new Set(out.split('\n').filter(Boolean));
}

// Merged work that reached target but not base, oldest first; a task keeps its newest record.
export function mergedSince(root: string, base: string, target: string): MergeRecord[] {
  const reached = commitsBetween(root, base, target);
  const merged = loadMerges(root)
    .filter((record) => record.outcome === 'merged' && reached.has(record.commit));
  const newest = new Map<string, MergeRecord>();
  for (const record of merged) {
    // Delete first so a task's newest record takes its place at the end of the order.
    newest.delete(record.taskId);
    newest.set(record.taskId, record);
  }
  return [...newest.values()];
}
