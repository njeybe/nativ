// Gathers the hotspot facts for a period from the event log, git history, the rule baseline and the files.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { readEvents, type ActivityEvent, type TaskChangesFact } from '../modules/insights/index.js';
import { resolveState, statePath } from '../modules/state/index.js';
import { loadModuleMap, moduleOf, SOURCE_EXTENSIONS } from '../modules/guards/index.js';
import { scoreHotspots, type HotspotFacts, type ScoredFile } from './hotspots.js';

const DAY_MS = 24 * 60 * 60 * 1000;
const DEFAULT_DAYS = 30;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const GIT_MAX_BYTES = 64 * 1024 * 1024;
const COMMIT_SEPARATOR = '\x1e';
const FIELD_SEPARATOR = '\x1f';

type Counts = HotspotFacts['findings'];
type Baselined = Record<string, number>;
interface Completion { taskId: string; changes?: TaskChangesFact }
interface BaselineRecord { rule: string; file: string }

export interface HotspotReport {
  since: string;
  hotspots: ScoredFile[];
}

export type HotspotResult = { report: HotspotReport } | { error: string };

/** The first instant of the period: the day given, else 30 days before now; null for a bad day. */
export function periodStart(now: Date, since?: string): Date | null {
  if (!since) return new Date(now.getTime() - DEFAULT_DAYS * DAY_MS);
  if (!DAY.test(since)) return null;
  const start = new Date(`${since}T00:00:00.000Z`);
  // Date rolls 2026-02-31 over to March, so a day only counts when it reads back unchanged.
  return Number.isNaN(start.getTime()) || start.toISOString().slice(0, 10) !== since ? null : start;
}

/** Source code only: not docs, data, lock files, tests, generated output or build folders. */
export function countablePath(file: string): boolean {
  if (!SOURCE_EXTENSIONS.has(path.extname(file).toLowerCase())) return false;
  if (/(^|\/)(tests?|__tests__)\//.test(file)) return false;
  if (/\.(test|spec)\.[cm]?[jt]sx?$/.test(file)) return false;
  if (/\.(min|generated)\.[^/]+$|\.d\.ts$/.test(file)) return false;
  return !/(^|\/)(generated|dist|build)\//.test(file);
}

function addCount(map: Map<string, Set<string>>, file: string, taskId: string): void {
  const tasks = map.get(file) ?? new Set<string>();
  tasks.add(taskId);
  map.set(file, tasks);
}

function completions(events: ActivityEvent[], fromIso: string): Completion[] {
  return events.flatMap((e) => (e.kind === 'task' && e.data.action === 'complete' && e.task && e.at >= fromIso
    ? [{ taskId: e.task.id, changes: e.data.changes }]
    : []));
}

function git(root: string, args: string[]): string {
  return execFileSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: GIT_MAX_BYTES });
}

function namesTask(message: string, taskId: string): boolean {
  const escaped = taskId.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(^|[^A-Za-z0-9_])${escaped}(?![A-Za-z0-9_])`).test(message);
}

/** Files of commits whose message names a task, for tasks whose complete event has no changes fact. */
function historyFiles(root: string, fromIso: string, taskIds: Set<string>): [string, string][] {
  if (taskIds.size === 0) return [];
  const format = `--format=${COMMIT_SEPARATOR}%H${FIELD_SEPARATOR}%B`;
  const messages = git(root, ['log', `--since=${fromIso}`, format]);
  const named = messages.split(COMMIT_SEPARATOR).filter(Boolean).flatMap((record) => {
    const [hash, message] = record.split(FIELD_SEPARATOR);
    return [...taskIds].filter((id) => namesTask(message, id)).map((id) => ({ hash: hash.trim(), id }));
  });
  if (named.length === 0) return [];
  const names = git(root, ['log', `--since=${fromIso}`, '--name-only', `--format=${COMMIT_SEPARATOR}%H`]);
  const filesByHash = new Map<string, string[]>();
  for (const record of names.split(COMMIT_SEPARATOR).filter(Boolean)) {
    const [hash, ...files] = record.split('\n').filter(Boolean);
    filesByHash.set(hash.trim(), files);
  }
  return named.flatMap(({ hash, id }) => (filesByHash.get(hash) ?? []).map((file): [string, string] => [file, id]));
}

/** Tasks that changed each file in the period: the complete events, then git history for the rest. */
function changedBy(root: string, events: ActivityEvent[], fromIso: string): Map<string, Set<string>> {
  const byFile = new Map<string, Set<string>>();
  const missing = new Set<string>();
  for (const done of completions(events, fromIso)) {
    if (!done.changes) {
      missing.add(done.taskId);
      continue;
    }
    for (const file of done.changes.files) addCount(byFile, file, done.taskId);
  }
  for (const [file, taskId] of historyFiles(root, fromIso, missing)) addCount(byFile, file, taskId);
  return byFile;
}

/** Findings with a path in the period, minus those answered declined. */
function findingsByFile(events: ActivityEvent[], fromIso: string): Map<string, Counts> {
  const declined = new Set<string>();
  for (const e of events) {
    if (e.kind === 'finding-answer' && e.data.outcome === 'declined') declined.add(e.data.id);
  }
  const byFile = new Map<string, Counts>();
  for (const e of events) {
    if (e.kind !== 'finding' || e.at < fromIso || !e.data.path || declined.has(e.data.id)) continue;
    const counts = byFile.get(e.data.path) ?? { high: 0, medium: 0, low: 0 };
    counts[e.data.severity] += 1;
    byFile.set(e.data.path, counts);
  }
  return byFile;
}

/** Baselined violations per file and rule, from the rule baseline in the project state. */
function baselinedByFile(root: string): Map<string, Baselined> {
  const file = statePath(resolveState(root), 'rulesBaseline');
  const byFile = new Map<string, Baselined>();
  if (!fs.existsSync(file)) return byFile;
  const data = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (data?.version !== 1 || !Array.isArray(data.entries)) throw new Error(`Cannot read ${file}`);
  for (const entry of data.entries as BaselineRecord[]) {
    const counts = byFile.get(entry.file) ?? {};
    counts[entry.rule] = (counts[entry.rule] ?? 0) + 1;
    byFile.set(entry.file, counts);
  }
  return byFile;
}

/** Lines of a file; the last line counts even without a final newline. */
function countLines(text: string): number {
  const newlines = text.split('\n').length - 1;
  return text.length > 0 && !text.endsWith('\n') ? newlines + 1 : newlines;
}

function linesOf(root: string, file: string): number | null {
  const full = path.join(root, file);
  if (!fs.existsSync(full) || !fs.statSync(full).isFile()) return null;
  return countLines(fs.readFileSync(full, 'utf8'));
}

/** One fact per countable file that still exists and has at least one fact besides its size. */
export function gatherFacts(root: string, events: ActivityEvent[], fromIso: string): HotspotFacts[] {
  const changes = changedBy(root, events, fromIso);
  const findings = findingsByFile(events, fromIso);
  const baselined = baselinedByFile(root);
  const paths = new Set([...changes.keys(), ...findings.keys(), ...baselined.keys()]);
  const moduleMap = loadModuleMap(root);
  return [...paths].filter(countablePath).sort().flatMap((file) => {
    const lines = linesOf(root, file);
    if (lines === null) return [];
    return [{
      path: file,
      module: moduleMap ? moduleOf(moduleMap, file) : null,
      taskChanges: changes.get(file)?.size ?? 0,
      findings: findings.get(file) ?? { high: 0, medium: 0, low: 0 },
      baselined: baselined.get(file) ?? {},
      lines,
    }];
  });
}

/** The hotspots of a period (30 days before now by default), scored from the project's facts. */
export function buildHotspotReport(root: string, options: { since?: string; now: Date }): HotspotResult {
  const start = periodStart(options.now, options.since);
  if (!start) return { error: '--since must be a real date (YYYY-MM-DD)' };
  const fromIso = start.toISOString();
  const facts = gatherFacts(root, readEvents(root).events, fromIso);
  const hotspots = scoreHotspots(facts).filter((file) => file.hotspot);
  return { report: { since: fromIso.slice(0, 10), hotspots } };
}
