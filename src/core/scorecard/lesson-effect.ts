// Scorecard view of lesson effect: first-try with the lesson vs the stored baseline.
export interface EffectLesson {
  id: string;
  insight: string;
  status: string;
  effect?: { deliveries: number; firstTryWith: number; firstTryBaseline: number | null };
}

export interface LessonEffectRow {
  id: string;
  insight: string;
  deliveries: number;
  firstTryRate: number;
  /** Null when the baseline was unknown. */
  baseline: number | null;
}

export function lessonEffectRows(lessons: EffectLesson[]): LessonEffectRow[] {
  return lessons
    .filter((l) => l.effect !== undefined && l.effect.deliveries > 0)
    .map((l) => ({
      id: l.id,
      insight: l.insight,
      deliveries: l.effect!.deliveries,
      firstTryRate: l.effect!.firstTryWith,
      baseline: l.effect!.firstTryBaseline,
    }));
}

function percent(rate: number): string {
  return `${Math.round(rate * 100)}%`;
}

function versusBefore(baseline: number | null): string {
  return baseline === null ? 'vs unknown before' : `vs ${percent(baseline)} before`;
}

export function renderLessonEffect(rows: LessonEffectRow[]): string {
  if (rows.length === 0) return 'Lesson effect\n  No lesson has been delivered to a task yet.';
  const lines = rows.map((r) => `  ${r.id}: first try ${percent(r.firstTryRate)} `
    + `${versusBefore(r.baseline)} (${r.deliveries} tasks) - ${r.insight}`);
  return ['Lesson effect', ...lines].join('\n');
}
