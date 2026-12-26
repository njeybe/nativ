import fs from 'node:fs';
import path from 'node:path';
import {
  resolveState, statePath, withFileLockSync, writeJsonAtomicSync,
} from '../../modules/state/index.js';
import type { Outcome } from './evaluate.js';
import { artifactKey, pruneArtifacts, type ArtifactRecord } from './journey-artifacts.js';
import type { PropertyEvidence } from './property-run.js';

/** The only writer of the `proofs` folder: one JSON file per task. */
export const MAX_ATTEMPTS = 20;

export interface CheckSummary {
  name: string;
  exitCode: number;
  durationMs: number;
  passed: number;
  failed: number;
  skipped: number;
  seed?: number;
  /** Seed, run count and any failure of a property check; absent for other kinds. */
  property?: PropertyEvidence;
  /** At most 300 characters, already redacted. */
  summary: string;
  /** Project-relative path of the full output of a failed check. */
  logFile?: string;
  /** Journey evidence kept for this check; files live under proof-artifacts. */
  artifacts?: ArtifactRecord[];
}

export interface ProofResult {
  id: string;
  outcome: Outcome;
  reason: string;
  fingerprint: string;
  /** Names of the test cases that decided it; older records have none. */
  cases?: string[];
}

export interface ProofAttempt {
  at: string;
  source: 'verify' | 'complete' | 'runner';
  mode: 'warn' | 'block';
  results: ProofResult[];
  checks: CheckSummary[];
}

export interface ProofReview {
  id: string;
  result: 'pass' | 'fail';
  at: string;
  by: string;
  fingerprint: string;
  note?: string;
}

export interface ProofFile {
  version: 1;
  attempts: ProofAttempt[];
  reviews: ProofReview[];
}

function proofFile(root: string, taskId: string): string {
  const dir = statePath(resolveState(root), 'proofs');
  return path.join(dir, `${taskId.replace(/[^\w.-]/g, '_')}.json`);
}

function emptyProof(): ProofFile {
  return { version: 1, attempts: [], reviews: [] };
}

function readProof(file: string): ProofFile {
  let raw: string;
  try {
    raw = fs.readFileSync(file, 'utf8');
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return emptyProof();
    throw err;
  }
  // The lock helper leaves an empty placeholder before the first write.
  if (!raw.trim()) return emptyProof();
  try {
    const parsed = JSON.parse(raw) as Partial<ProofFile>;
    return { version: 1, attempts: parsed.attempts ?? [], reviews: parsed.reviews ?? [] };
  } catch {
    throw new Error(`The proof file ${file} is not valid JSON.`);
  }
}

export function loadProof(root: string, taskId: string): ProofFile {
  return readProof(proofFile(root, taskId));
}

function mutateProof(root: string, taskId: string, change: (proof: ProofFile) => void): void {
  const file = proofFile(root, taskId);
  withFileLockSync(file, () => {
    const proof = readProof(file);
    change(proof);
    writeJsonAtomicSync(file, proof);
  });
}

export function recordAttempt(root: string, taskId: string, attempt: ProofAttempt): void {
  mutateProof(root, taskId, (proof) => {
    proof.attempts = [...proof.attempts, attempt].slice(-MAX_ATTEMPTS);
    pruneArtifacts(root, taskId, proof.attempts.map((a) => artifactKey(a.at)));
  });
}

/** A new decision replaces the earlier one for the same criterion. */
export function recordReview(root: string, taskId: string, review: ProofReview): void {
  mutateProof(root, taskId, (proof) => {
    proof.reviews = [...proof.reviews.filter((r) => r.id !== review.id), review];
  });
}
