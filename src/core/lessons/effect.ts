// Delivery record and effect of a suggested lesson; see easy-adoption design, lessons "Effect".
export const MIN_DELIVERIES = 10;
export const STALE_DAYS = 60;
const DAY = 86400000;

/** First-try rate before a lesson; rate is null when too few earlier tasks were measured. */
export interface LessonBaseline {
  rate: number | null;
  tasks: number;
}

export const UNKNOWN_BASELINE: LessonBaseline = { rate: null, tasks: 0 };

export interface LessonEffect {
  deliveries: number;
  firstTryWith: number;
  /** Null when the baseline was unknown, so no gain can be judged. */
  firstTryBaseline: number | null;
  /** Earlier tasks the baseline was measured on; absent when stored before this was recorded. */
  baselineTasks?: number;
  /** Baseline filled in later for an already approved lesson. */
  recalculated?: boolean;
  decidedAt: string;
  lastDeliveredAt?: string;
}

export function newEffect(baseline: LessonBaseline, decidedAt: string): LessonEffect {
  return {
    deliveries: 0,
    firstTryWith: 0,
    firstTryBaseline: baseline.rate,
    baselineTasks: baseline.tasks,
    decidedAt,
  };
}

/** Count one delivery; `firstTryWith` is the running first-try rate of tasks that got the lesson. */
export function recordDelivery(e: LessonEffect, firstTry: boolean | null, at: string): LessonEffect {
  const passed = e.firstTryWith * e.deliveries + (firstTry ? 1 : 0);
  const deliveries = e.deliveries + 1;
  return { ...e, deliveries, firstTryWith: passed / deliveries, lastDeliveredAt: at };
}

export type ExpireReason = 'no-gain' | 'stale';

export function expireReason(e: LessonEffect, now: number): ExpireReason | null {
  const last = Date.parse(e.lastDeliveredAt ?? e.decidedAt);
  if (now - last > STALE_DAYS * DAY) return 'stale';
  const baseline = e.firstTryBaseline;
  if (baseline === null || e.baselineTasks === undefined || e.recalculated === true) return null;
  if (e.deliveries >= MIN_DELIVERIES && e.firstTryWith <= baseline) return 'no-gain';
  return null;
}
