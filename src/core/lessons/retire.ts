import fs from 'node:fs';
import path from 'node:path';

/** Lessons that no longer help: no gain over baseline after enough uses, or files all gone. */

export const RETIRE_MIN_DELIVERIES = 8;

export interface RetireLesson {
  rule?: unknown;
  id: string;
  insight: string;
  status: string;
  files?: string[];
  effect?: { deliveries: number; firstTryWith: number; firstTryBaseline: number | null };
}

export type RetireReason = 'no-gain' | 'files-gone';

export interface RetireCandidate {
  id: string;
  insight: string;
  reason: RetireReason;
  detail: string;
}

const percent = (rate: number): string => `${Math.round(rate * 100)}%`;

function candidateFor(
  l: RetireLesson,
  minDeliveries: number,
  fileExists: (pattern: string) => boolean,
): RetireCandidate | null {
  const e = l.effect;
  if (e && e.firstTryBaseline !== null && e.deliveries >= minDeliveries
    && e.firstTryWith <= e.firstTryBaseline) {
    const detail = `first try ${percent(e.firstTryWith)} vs ${percent(e.firstTryBaseline)} before, `
      + `after ${e.deliveries} tasks`;
    return { id: l.id, insight: l.insight, reason: 'no-gain', detail };
  }
  if (l.files?.length && !l.files.some(fileExists)) {
    return { id: l.id, insight: l.insight, reason: 'files-gone', detail: 'none of its files exist any more' };
  }
  return null;
}

export function retireCandidates(
  learnings: RetireLesson[],
  minDeliveries: number = RETIRE_MIN_DELIVERIES,
  fileExists: (pattern: string) => boolean = () => true,
): RetireCandidate[] {
  const found: RetireCandidate[] = [];
  for (const l of learnings) {
    if (l.rule || l.status !== 'approved') continue;
    const c = candidateFor(l, minDeliveries, fileExists);
    if (c) found.push(c);
  }
  return found;
}

/** True when the pattern's fixed part (up to the first glob character) exists under root. */
export function patternExists(root: string, pattern: string): boolean {
  const base = pattern.split(/[*?[{]/)[0];
  if (!base) return true;
  return fs.existsSync(path.join(root, base));
}

export function renderRetireCandidates(items: RetireCandidate[]): string {
  if (items.length === 0) return '';
  const lines = items.map((c) => `  - ${c.id} (${c.reason}): ${c.detail} - ${c.insight}`);
  return ['Retire candidates (nativ learn retire <id>)', ...lines].join('\n');
}
