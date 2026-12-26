import fs from 'node:fs';
import path from 'node:path';
import { resolveState, statePath, withFileLockSync, writeJsonAtomicSync } from '../modules/state/index.js';

/**
 * The task ledger `.ai/.governor_ledger.json`: per-task failure counts and start commits.
 * Every read-modify-write holds a file lock and replaces the file atomically.
 */

export interface LedgerEntry {
  consecutiveFailures: number;
  lastFailureTime: string;
  lastRuleId?: string;
  lastViolation?: string;
  patchCount: number;
  /** Consecutive failed gate runs; the gate blocks the task on the third. */
  verifyFailures?: number;
  /** Consecutive gate runs killed by the time limit; not counted as failures. */
  verifyTimeouts?: number;
  attemptsBlockedAt?: string;
  /** Commit recorded at `nativ task start`; the test-integrity guard diffs against it. */
  baselineRef?: string;
  baselineRecordedAt?: string;
  /** Commit of the first start after an approved release; the scope and no-change checks use it. */
  scopeBaseRef?: string;
  /** Set by an approved release; the next start takes a new start point and clears it. */
  freshStart?: boolean;
  /** Content hash of each file already differing from HEAD at task start (main checkout only). */
  startSnapshot?: Record<string, string>;
  /** Hash of each file the last gate run left dirty; that output is not the agent's write. */
  gateLeftovers?: Record<string, string>;
  /** Dirty files before a gate run that is still going; a change since then may be its output. */
  gatePendingBase?: Record<string, string>;
}

export type TaskFailureLedger = Record<string, LedgerEntry>;

export function ledgerPath(targetDir: string): string {
  return statePath(resolveState(targetDir), 'ledger');
}

function readLedgerFile(file: string): TaskFailureLedger {
  try {
    const raw = fs.readFileSync(file, 'utf8');
    // The lock helpers create an empty placeholder before the first write.
    return raw.trim() ? (JSON.parse(raw) as TaskFailureLedger) : {};
  } catch {
    return {};
  }
}

export function loadLedger(targetDir: string): TaskFailureLedger {
  return readLedgerFile(ledgerPath(targetDir));
}

/** Locked read-modify-write of the ledger; the mutator's return value is passed through. */
export function mutateLedger<T>(targetDir: string, mutator: (ledger: TaskFailureLedger) => T): T {
  const file = ledgerPath(targetDir);
  return withFileLockSync(file, () => {
    const ledger = readLedgerFile(file);
    const result = mutator(ledger);
    writeJsonAtomicSync(file, ledger);
    return result;
  });
}

/** Resets the failure count after a pass; a ledger write error must not fail the task. */
export function recordLedgerSuccess(targetDir: string, taskId: string): void {
  try {
    mutateLedger(targetDir, (ledger) => {
      if (ledger[taskId]) ledger[taskId].consecutiveFailures = 0;
    });
  } catch {
    // Non-fatal
  }
}

/** An approved release gives the next start a new start point; a task with no entry needs none. */
export function requestFreshStart(targetDir: string, taskId: string): void {
  try {
    mutateLedger(targetDir, (ledger) => {
      if (ledger[taskId]) ledger[taskId].freshStart = true;
    });
  } catch {
    // Non-fatal
  }
}

/** Adds the files a gate run left behind to the task's record; a ledger write error must not fail the task. */
export function recordGateLeftovers(
  targetDir: string, taskId: string, files: Record<string, string>,
  pendingBase?: Record<string, string>,
): void {
  try {
    mutateLedger(targetDir, (ledger) => {
      const entry = ledger[taskId] ?? { consecutiveFailures: 0, lastFailureTime: '', patchCount: 0 };
      entry.gateLeftovers = { ...entry.gateLeftovers, ...files };
      entry.gatePendingBase = pendingBase;
      ledger[taskId] = entry;
    });
  } catch {
    // Non-fatal
  }
}

/** Start point for the scope checks: the first start after the last approved release, else the first start. */
export function ledgerBaseline(targetDir: string, taskId: string): string | null {
  const entry = loadLedger(targetDir)[taskId];
  return entry?.scopeBaseRef ?? entry?.baselineRef ?? null;
}
