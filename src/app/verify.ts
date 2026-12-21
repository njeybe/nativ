// Verify use case: run task verification commands on demand. Data and text lines, no printing.
import { verifyBatch, digestFailure, parseIsolation } from '../modules/gate/index.js';
import type { BatchVerificationResult } from '../modules/gate/index.js';
import type { Rendered } from './task-text.js';

export interface VerifyInput {
  root: string;
  taskId?: string;
  milestone?: string;
  all?: boolean;
  timeout?: number;
  isolation?: string;
  clean?: boolean;
  seed?: number;
}

const MAX_SEED = 2 ** 31 - 1;

function checkSeed(seed: number | undefined): void {
  if (seed === undefined) return;
  if (Number.isInteger(seed) && seed >= 1 && seed <= MAX_SEED) return;
  throw new Error(`--seed must be a whole number from 1 to ${MAX_SEED}, got "${seed}"`);
}

export function verifyTasks(input: VerifyInput): Promise<BatchVerificationResult> {
  checkSeed(input.seed);
  return verifyBatch(input.root, {
    taskId: input.taskId,
    milestoneId: input.milestone,
    all: input.all,
    timeout: input.timeout,
    seed: input.seed,
    isolation: parseIsolation(input),
  });
}

/** Passing runs need no output; failing ones get a digest and the path to the full log. */
export function compactBatch(batch: BatchVerificationResult, root: string): BatchVerificationResult {
  return {
    ...batch,
    tasks: batch.tasks.map((t) => {
      if (t.result.success) return { ...t, result: { ...t.result, stdout: '', stderr: '' } };
      const { stdout, stderr, logFile } = digestFailure(root, t.taskId, t.result);
      return { ...t, result: { ...t.result, stdout, stderr, logFile } };
    }),
  };
}

/** The compact batch as one JSON line; failed when any task failed. */
export function renderVerifyJson(batch: BatchVerificationResult, root: string): Rendered {
  return { lines: [{ text: JSON.stringify(compactBatch(batch, root)) }], failed: batch.failed > 0 };
}
