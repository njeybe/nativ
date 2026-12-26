import fs from 'node:fs';
import path from 'node:path';
import { resolveState, statePath } from '../../modules/state/index.js';
import type { BaselineEntry } from './rule-baseline.js';
import { loadModuleMap, moduleOf, type ModuleMap } from './module-map.js';

export type BaselineReason = 'shrink' | 'accept';

export interface BaselineChange {
  reason: BaselineReason;
  taskId?: string;
}

export interface BaselineHistoryLine {
  at: string;
  taskId?: string;
  reason: BaselineReason;
  byRule: Record<string, number>;
  byModule: Record<string, number>;
}

// Without a module map, every entry counts toward one project-wide total.
const PROJECT_MODULE = '(project)';
const NO_MODULE = '(none)';

const historyPath = (root: string) => statePath(resolveState(root), 'baselineHistory');

function countByRule(entries: BaselineEntry[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const entry of entries) counts[entry.rule] = (counts[entry.rule] ?? 0) + 1;
  return counts;
}

// A bad module map must not block the baseline write; the history then counts the project as one.
function readModuleMap(root: string): ModuleMap | null {
  try {
    return loadModuleMap(root);
  } catch (error) {
    const reason = (error as Error).message.split('\n')[0];
    process.stderr.write(`Invalid module map, baseline history counts under ${PROJECT_MODULE}: ${reason}\n`);
    return null; // nativ-allow-fallback: the history line is still written
  }
}

function countByModule(root: string, entries: BaselineEntry[]): Record<string, number> {
  const map = readModuleMap(root);
  if (!map) return { [PROJECT_MODULE]: entries.length };
  const counts: Record<string, number> = {};
  for (const entry of entries) {
    const name = moduleOf(map, entry.file) ?? NO_MODULE;
    counts[name] = (counts[name] ?? 0) + 1;
  }
  return counts;
}

/** Appends one line describing the baseline after a change; earlier lines are never rewritten. */
export function appendBaselineHistory(root: string, change: BaselineChange, entries: BaselineEntry[]): void {
  const line: BaselineHistoryLine = {
    at: new Date().toISOString(),
    ...(change.taskId && { taskId: change.taskId }),
    reason: change.reason,
    byRule: countByRule(entries),
    byModule: countByModule(root, entries),
  };
  const file = historyPath(root);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.appendFileSync(file, `${JSON.stringify(line)}\n`);
}

function parseLine(text: string): BaselineHistoryLine | null {
  try {
    const value = JSON.parse(text);
    return typeof value?.at === 'string' && typeof value.reason === 'string' ? value : null;
  } catch {
    return null; // a broken line is skipped, the rest of the history still reads
  }
}

/** Every readable history line, oldest first; a missing file has no history. */
export function readBaselineHistory(root: string): BaselineHistoryLine[] {
  let text: string;
  try {
    text = fs.readFileSync(historyPath(root), 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw error;
  }
  return text.split('\n').filter(Boolean).flatMap((line) => {
    const parsed = parseLine(line);
    return parsed ? [parsed] : [];
  });
}
