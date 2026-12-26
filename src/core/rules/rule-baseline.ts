import { readFileSync } from 'node:fs';
import { resolveState, statePath, withFileLockSync, writeJsonAtomicSync } from '../../modules/state/index.js';
import { appendBaselineHistory, type BaselineChange } from './baseline-history.js';
import type { RuleHit } from './rule-types.js';

export interface BaselineEntry {
  rule: string;
  file: string;
  what: string;
  text: string;
  at: string;
  by?: string;
  reason?: string;
}

export interface BaselineMatch {
  open: RuleHit[];
  matched: { hit: RuleHit; entry: BaselineEntry }[];
  stale: BaselineEntry[];
}

export const baselinePath = (root: string) => statePath(resolveState(root), 'rulesBaseline');

function validate(entries: BaselineEntry[]): BaselineEntry[] {
  if (!Array.isArray(entries)) throw new Error('Expected a list of entries.');
  entries.forEach((entry, index) => {
    const fields = ['rule', 'file', 'what', 'text', 'at'] as const;
    if (!entry || fields.some((key) => typeof entry[key] !== 'string' || !entry[key].trim())
      || (entry.by !== undefined && typeof entry.by !== 'string')
      || (entry.reason !== undefined && typeof entry.reason !== 'string')) {
      throw new Error('Invalid baseline entry at index ' + index + '.');
    }
  });
  return entries;
}

export function loadBaseline(root: string): BaselineEntry[] {
  try {
    const data = JSON.parse(readFileSync(baselinePath(root), 'utf8'));
    if (data?.version !== 1) throw new Error('Expected version 1.');
    return validate(data.entries);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    const detail = error instanceof SyntaxError ? 'Invalid JSON.' : (error as Error).message;
    throw new Error('Cannot read rules-baseline.json. ' + detail);
  }
}

export function matchBaseline(rule: string, hits: RuleHit[], entries: BaselineEntry[]): BaselineMatch {
  const remaining = entries.filter((e) => e.rule === rule);
  const result: BaselineMatch = { open: [], matched: [], stale: remaining };
  const edited: RuleHit[] = [];
  function pair(hit: RuleHit, exact: boolean): boolean {
    const index = remaining.findIndex((e) => e.file === hit.file && e.what === hit.what
      && (!exact || e.text === hit.text));
    if (index < 0) return false;
    const [entry] = remaining.splice(index, 1);
    result.matched.push({ hit, entry });
    return true;
  }
  for (const hit of [...hits].sort((a, b) => a.line - b.line)) {
    if (!pair(hit, true)) edited.push(hit);
  }
  for (const hit of edited) {
    if (!pair(hit, false)) result.open.push(hit);
  }
  return result;
}

const snapshot = (list: BaselineEntry[]) => JSON.stringify(list.map((entry) => JSON.stringify(entry)).sort());

// Every write of the baseline goes through here; a change is recorded in the history.
export function saveBaseline(
  root: string,
  update: (entries: BaselineEntry[]) => BaselineEntry[],
  change: BaselineChange = { reason: 'accept' },
): BaselineEntry[] {
  const file = baselinePath(root);
  return withFileLockSync(file, () => {
    const before = loadBaseline(root);
    const entries = validate(update(before));
    entries.sort((a, b) => a.rule.localeCompare(b.rule) || a.file.localeCompare(b.file)
      || a.what.localeCompare(b.what));
    writeJsonAtomicSync(file, { version: 1, entries });
    if (snapshot(entries) !== snapshot(before)) appendBaselineHistory(root, change, entries);
    return entries;
  });
}
