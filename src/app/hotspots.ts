// Hotspot score: where task changes, findings, baselined violations and size pile up. Pure: same facts, same result.

export interface HotspotFacts {
  path: string;
  module: string | null;
  taskChanges: number;
  findings: { high: number; medium: number; low: number };
  baselined: Record<string, number>;
  lines: number;
}

export interface HotspotWeights {
  changes: number;
  findings: number;
  baselined: number;
  size: number;
}

export interface HotspotParts {
  changes: number;
  findings: number;
  baselined: number;
  size: number;
}

export interface ScoredFile extends HotspotFacts {
  score: number;
  hotspot: boolean;
}

export const HOTSPOT_LINE_LIMIT = 300;
export const HOTSPOT_MIN_SCORE = 0.4;
export const HOTSPOT_MIN_PARTS = 2;
export const DEFAULT_WEIGHTS: HotspotWeights = { changes: 0.35, findings: 0.3, baselined: 0.2, size: 0.15 };

const SATURATE = { changes: 12, findings: 12, baselined: 5 };

const cap = (value: number, full: number): number => Math.min(1, value / full);

/** The four parts of the score, each from 0 to 1 before its weight. */
export function hotspotParts(facts: HotspotFacts): HotspotParts {
  const { high, medium, low } = facts.findings;
  const baselinedTotal = Object.values(facts.baselined).reduce((sum, count) => sum + count, 0);
  return {
    changes: cap(facts.taskChanges, SATURATE.changes),
    findings: cap(3 * high + 2 * medium + low, SATURATE.findings),
    baselined: cap(baselinedTotal, SATURATE.baselined),
    size: cap(Math.max(0, facts.lines - HOTSPOT_LINE_LIMIT), HOTSPOT_LINE_LIMIT),
  };
}

function comparePaths(a: string, b: string): number {
  if (a === b) return 0;
  return a < b ? -1 : 1;
}

function compareScored(a: ScoredFile, b: ScoredFile): number {
  if (a.score !== b.score) return b.score - a.score;
  return comparePaths(a.path, b.path);
}

/** Every file scored, highest first, then by path; `hotspot` marks the ones that qualify. */
export function scoreHotspots(facts: HotspotFacts[], weights: Partial<HotspotWeights> = {}): ScoredFile[] {
  const w = { ...DEFAULT_WEIGHTS, ...weights };
  const scored = facts.map((file) => {
    const parts = hotspotParts(file);
    const raw = w.changes * parts.changes + w.findings * parts.findings
      + w.baselined * parts.baselined + w.size * parts.size;
    const score = Math.round(raw * 100) / 100;
    const partsAboveZero = Object.values(parts).filter((value) => value > 0).length;
    const hotspot = score >= HOTSPOT_MIN_SCORE && partsAboveZero >= HOTSPOT_MIN_PARTS;
    return { ...file, score, hotspot };
  });
  return scored.sort(compareScored);
}
