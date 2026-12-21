import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { taskCriteria } from '../../modules/plan/index.js';
import {
  matchesTarget, normalizeSlashes, type FeatureMap, type MasterPlanTask,
} from '../../modules/state/index.js';

type FingerprintTask = Pick<MasterPlanTask, 'acceptanceCriteria' | 'acceptanceMap' | 'targetFiles'>;

const GLOB = /[*?]/;
const LIST_BUFFER = 64 * 1024 * 1024;

function stable(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stable).join(',')}]`;
  if (typeof value !== 'object' || value === null) return JSON.stringify(value) ?? 'null';
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => a.localeCompare(b));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${stable(v)}`).join(',')}}`;
}

function walk(root: string, rel: string, out: string[]): void {
  for (const entry of fs.readdirSync(path.join(root, rel), { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name.startsWith('.')) continue;
    const child = rel ? `${rel}/${entry.name}` : entry.name;
    if (entry.isDirectory()) walk(root, child, out);
    else if (entry.isFile()) out.push(child);
  }
}

/** Files of the project: git's list when it works (it knows ignore rules), else a plain walk. */
function listFiles(root: string): string[] {
  try {
    const raw = execFileSync('git', ['ls-files', '-co', '--exclude-standard', '-z'], {
      cwd: root, encoding: 'utf8', maxBuffer: LIST_BUFFER, stdio: ['ignore', 'pipe', 'ignore'],
    });
    return raw.split('\0').filter(Boolean).map(normalizeSlashes);
  } catch {
    const out: string[] = [];
    walk(root, '', out);
    return out;
  }
}

function isFile(file: string): boolean {
  try {
    return fs.statSync(file).isFile();
  } catch {
    return false;
  }
}

function expand(root: string, targets: string[]): { files: string[]; missing: string[] } {
  const files = new Set<string>();
  const missing: string[] = [];
  let listed: string[] | null = null;
  for (const target of targets) {
    const entry = normalizeSlashes(target.trim()).replace(/^\.\//, '');
    if (!GLOB.test(entry) && isFile(path.join(root, entry))) {
      files.add(entry);
      continue;
    }
    listed ??= listFiles(root);
    const found = listed.filter((f) => matchesTarget(f, entry) || matchesTarget(f, `${entry.replace(/\/$/, '')}/`));
    if (found.length === 0) missing.push(entry);
    for (const f of found) files.add(f);
  }
  return { files: [...files].sort(), missing: missing.sort() };
}

function contentHash(root: string, rel: string): string {
  try {
    return createHash('sha256').update(fs.readFileSync(path.join(root, rel))).digest('hex');
  } catch {
    return 'unreadable';
  }
}

/** The feature a criterion's journey checks walk through, by check name; empty without journeys. */
export function journeyFeatures(task: FingerprintTask, id: string): Array<{ check: string; feature: string }> {
  const map = task.acceptanceMap;
  const used = new Set((map?.criteria[id]?.evidence ?? []).map((e) => e.check));
  const found: Array<{ check: string; feature: string }> = [];
  for (const name of [...used].sort()) {
    const check = map?.checks[name];
    if (check?.kind === 'journey' && check.journey) found.push({ check: name, feature: check.journey.feature });
  }
  return found;
}

/** Hash of what a criterion's proof depends on: its text, its map entry, its checks and the code. */
export function criterionFingerprint(
  root: string, task: FingerprintTask, id: string, features?: FeatureMap,
): string {
  const map = task.acceptanceMap;
  const req = map?.criteria[id];
  const text = taskCriteria(task).find((c) => c.id === id)?.text ?? null;
  const used = [...new Set((req?.evidence ?? []).map((e) => e.check))].sort();
  const checks = used.map((name) => [name, map?.checks[name] ?? null]);
  const targets = [...(task.targetFiles ?? [])];
  for (const name of used) targets.push(...(map?.checks[name]?.files ?? []));
  const journeys = journeyFeatures(task, id).map(({ check, feature }) => {
    const entry = features?.features[feature] ?? null;
    targets.push(...(entry?.code ?? []));
    return { check, feature, entry };
  });
  const { files, missing } = expand(root, targets);
  const hash = createHash('sha256');
  const basis: Record<string, unknown> = { id, text, req: req ?? null, checks, missing };
  if (journeys.length > 0) basis.journeys = journeys;
  hash.update(stable(basis));
  for (const rel of files) hash.update(`\n${rel}\0${contentHash(root, rel)}`);
  return hash.digest('hex');
}
