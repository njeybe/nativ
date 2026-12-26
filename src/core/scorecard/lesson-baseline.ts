import { matchesTarget } from '../../modules/state/index.js';

export interface BaselineTask {
  role: string | null;
  files: string[];
  finishedAt: string;
  firstTry: boolean | null;
}

export interface BaselineQuery {
  /** Absent matches every role. */
  role?: string;
  /** Lesson file patterns; empty matches every task. */
  files: string[];
  before: string;
}

export interface BaselineResult {
  rate: number | null;
  tasks: number;
}

/** Fewer earlier tasks than this and the baseline is unknown, not 0. */
export const MIN_BASELINE_TASKS = 5;

function area(file: string): string {
  return file.split('/').slice(0, 2).join('/');
}

function matchesLesson(file: string, query: BaselineQuery, areas: Set<string>): boolean {
  return areas.has(area(file)) || query.files.some((pattern) => matchesTarget(file, pattern));
}

// First-try pass rate of earlier tasks with the same role and a file the lesson covers.
export function lessonBaseline(tasks: BaselineTask[], query: BaselineQuery): BaselineResult {
  const areas = new Set(query.files.map(area));
  const cutoff = Date.parse(query.before);
  const matching = tasks.filter((t) => t.firstTry !== null
    && (query.role === undefined || t.role === query.role)
    && Date.parse(t.finishedAt) < cutoff
    && (query.files.length === 0 || t.files.some((f) => matchesLesson(f, query, areas))));
  if (matching.length < MIN_BASELINE_TASKS) return { rate: null, tasks: matching.length };
  const passed = matching.filter((t) => t.firstTry).length;
  return { rate: passed / matching.length, tasks: matching.length };
}
