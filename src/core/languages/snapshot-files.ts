import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { resolveAssetDir } from '../asset-dir.js';
import { matchesTarget, normalizeSlashes } from '../path-match.js';

/** Globs of the files that hold stored expected values, such as snapshots and golden files. */
export const snapshotPatterns = z.array(z.string().min(1)).min(1);

const snapshotsOnly = z.object({ snapshots: snapshotPatterns });

/** The shipped runner settings file: its path and its parsed JSON, before the schema check. */
export interface ShippedRunnerFile {
  file: string;
  raw: unknown;
}

let shippedFile: ShippedRunnerFile | undefined;

/** Reads data/test-runners.json once. A missing or invalid file throws, naming the path. */
export function readShippedRunnerFile(): ShippedRunnerFile {
  if (shippedFile) return shippedFile;
  const file = path.join(resolveAssetDir(import.meta.url, 'data'), 'test-runners.json');
  if (!fs.existsSync(file)) throw new Error(`Runner settings file not found: ${file}`);
  let raw: unknown;
  try {
    raw = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (err) {
    throw new Error(`Invalid runner settings ${file}: not valid JSON (${(err as Error).message})`);
  }
  shippedFile = { file, raw };
  return shippedFile;
}

let snapshotGlobs: string[] | undefined;

/** The snapshot globs of the shipped file; a list that breaks the schema throws, naming it. */
function shippedSnapshots(): string[] {
  if (snapshotGlobs) return snapshotGlobs;
  const { file, raw } = readShippedRunnerFile();
  const result = snapshotsOnly.safeParse(raw);
  if (!result.success) {
    const issues = result.error.issues.map((issue) => {
      return `${issue.path.join('.') || '(root)'}: ${issue.message}`;
    });
    throw new Error(`Invalid runner settings ${file}: ${issues.join('; ')}`);
  }
  snapshotGlobs = result.data.snapshots;
  return snapshotGlobs;
}

/** Whether a file holds stored expected values, such as snapshots and golden files. */
export function isSnapshotFile(file: string): boolean {
  const rel = normalizeSlashes(file);
  return shippedSnapshots().some((pattern) => matchesTarget(rel, pattern));
}
