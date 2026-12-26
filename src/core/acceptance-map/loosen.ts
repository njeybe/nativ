import type {
  AcceptanceCheck, AcceptanceMap, CriterionRequirement, EvidenceEntry,
} from '../../modules/state/index.js';
import { kindSatisfies } from './criteria.js';

function same(a: unknown, b: unknown): boolean {
  return JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
}

function propertyChanges(name: string, old: AcceptanceCheck, now: AcceptanceCheck): string[] {
  const reasons: string[] = [];
  if (old.kind === 'property' && now.kind !== 'property') {
    reasons.push(`check ${name}: the kind was changed away from property`);
  }
  const oldRuns = old.property?.runs;
  if (oldRuns === undefined) return reasons;
  const nowRuns = now.property?.runs;
  if (nowRuns === undefined) reasons.push(`check ${name}: the property runs were removed`);
  else if (nowRuns < oldRuns) reasons.push(`check ${name}: the property runs were lowered`);
  return reasons;
}

function checkChanges(name: string, before: AcceptanceMap, after: AcceptanceMap): string[] {
  const old = before.checks[name];
  const now = after.checks[name];
  if (!now) return old.kind === 'journey' ? [`check ${name}: the journey check was removed`] : [];
  const reasons: string[] = [];
  if (old.run !== now.run) reasons.push(`check ${name}: the command changed`);
  if (!same(old.journey, now.journey)) reasons.push(`check ${name}: the journey changed`);
  if (!same(old.report, now.report)) reasons.push(`check ${name}: the report changed`);
  const kept = new Set(now.files ?? []);
  if ((old.files ?? []).some((f) => !kept.has(f))) reasons.push(`check ${name}: a file was removed`);
  reasons.push(...propertyChanges(name, old, now));
  return reasons;
}

function missingTexts(before: string[] | undefined, after: string[] | undefined): string[] {
  const kept = new Set(after ?? []);
  return (before ?? []).filter((t) => !kept.has(t));
}

function entryChanges(id: string, old: EvidenceEntry, now: EvidenceEntry | undefined): string[] {
  const where = `criterion ${id}, check ${old.check}`;
  if (!now) return [`${where}: the evidence entry was removed`];
  const reasons = missingTexts(old.tests, now.tests).map((t) => `${where}: the test text "${t}" was removed`);
  if (old.regression === true && now.regression !== true) {
    reasons.push(`${where}: the regression requirement was removed`);
  }
  return reasons;
}

function evidenceChanges(id: string, old: CriterionRequirement, now: CriterionRequirement): string[] {
  const oldEntries = old.evidence ?? [];
  if (oldEntries.length > 0 && now.evidence === undefined && now.review !== undefined) {
    return [`criterion ${id}: evidence was turned into review`];
  }
  const nowEntries = now.evidence ?? [];
  return oldEntries.flatMap((entry) => {
    const match = nowEntries.find((e) => e.check === entry.check);
    return entryChanges(id, entry, match);
  });
}

function requirementChanges(id: string, old: CriterionRequirement, now: CriterionRequirement | undefined): string[] {
  if (!now) return [`criterion ${id}: the entry was removed`];
  const reasons = evidenceChanges(id, old, now);
  for (const text of missingTexts(old.tests, now.tests)) {
    reasons.push(`criterion ${id}: the test text "${text}" was removed`);
  }
  if (old.review !== undefined && now.review === undefined && now.evidence === undefined) {
    reasons.push(`criterion ${id}: the review was removed`);
  }
  if (old.kind !== undefined && (now.kind === undefined || !kindSatisfies(now.kind, old.kind))) {
    reasons.push(`criterion ${id}: the required kind was removed or lowered`);
  }
  return reasons;
}

/** Plain reasons a new map is weaker than the old one; empty when it only adds. */
export function loosensMap(before: AcceptanceMap | undefined, after: AcceptanceMap | undefined): string[] {
  if (!before) return [];
  if (!after) return ['the whole acceptance map was removed'];
  const reasons: string[] = [];
  for (const name of Object.keys(before.checks)) reasons.push(...checkChanges(name, before, after));
  for (const [id, old] of Object.entries(before.criteria)) {
    reasons.push(...requirementChanges(id, old, after.criteria[id]));
  }
  return reasons;
}
