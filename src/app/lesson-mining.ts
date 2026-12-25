import { appendCard } from '../modules/guards/index.js';
import { readEvents } from '../modules/insights/index.js';
import {
  mineLessons, candidatesFile, loadLearnings, decideLearning, expireReason,
  lacksBaselineTasks, recalculateBaselines, type Learning,
} from '../modules/learning/index.js';
import { baselineReader, type BaselineReader } from '../modules/governance/index.js';
import { pruneWithRollup } from '../modules/gate/index.js';
import type { MasterPlan } from '../modules/state/index.js';
import { draftAfterMining, type Complete } from './lesson-draft.js';
import { fileRoutedCandidates, type CardInput, type RouteDeps, type RouteResult } from './lesson-routes.js';

export { draftAfterMining };
export type { Complete, RouteDeps };

/** Opens a decision card; the owner sees it in nativ card list. */
function openCardFile(root: string, input: CardInput): void {
  appendCard(root, input.item, input.reason);
}

export function defaultRouteDeps(): RouteDeps {
  return { openCard: openCardFile };
}

export interface TaskFiles { id: string; targetFiles: string[] }

export function planTasks(plan: MasterPlan): TaskFiles[] {
  return plan.milestones.flatMap((m) =>
    m.tasks.map((t) => ({ id: t.id, targetFiles: t.targetFiles ?? [] })));
}

/** Files architect and human routes for the mined candidates. */
export function routeMined(root: string, tasks: TaskFiles[], deps: RouteDeps): RouteResult {
  const taskFiles = new Map(tasks.map((t) => [t.id, t.targetFiles]));
  return fileRoutedCandidates(root, candidatesFile(root), (id) => taskFiles.get(id) ?? [], deps);
}

function reportFailure(what: string, err: unknown): void {
  const message = err instanceof Error ? err.message : String(err);
  process.stderr.write(`${what}: ${message}; the next prune retries\n`);
}

function decidedAt(lesson: Learning): string {
  if (!lesson.effect) throw new Error(`${lesson.id} has no delivery record to judge.`);
  return lesson.effect.decidedAt;
}

/** Judges legacy lessons on the tasks finished before each one was approved. */
function recalculateLegacy(root: string): void {
  if (!loadLearnings(root).learnings.some(lacksBaselineTasks)) return;
  const readBaseline: BaselineReader = baselineReader(root);
  recalculateBaselines(root, (lesson) => readBaseline(lesson, decidedAt(lesson)));
}

/** Expires approved lessons that show no gain or went stale; returns how many. */
export function expireLessons(root: string, now: number = Date.now()): number {
  recalculateLegacy(root);
  let count = 0;
  for (const lesson of loadLearnings(root).learnings) {
    if (lesson.status !== 'approved' || !lesson.effect) continue;
    const reason = expireReason(lesson.effect, now);
    if (!reason) continue;
    const done = decideLearning(root, lesson.id, 'expired', `Expired: ${reason}`);
    if (typeof done !== 'string') count += 1;
  }
  return count;
}

/**
 * Mines lessons from the event log, then prunes it; a mining or drafting failure
 * never stops the prune. Drafting runs in the background when `complete` is given.
 */
export function mineThenPrune(
  root: string, plan: MasterPlan, complete?: Complete, routeDeps: RouteDeps = defaultRouteDeps(),
): string[] {
  const tasks = planTasks(plan);
  try {
    expireLessons(root);
  } catch (err) {
    reportFailure('lesson expiry skipped', err);
  }
  try {
    const store = mineLessons(root, tasks, readEvents(root).events);
    try {
      routeMined(root, tasks, routeDeps);
    } catch (err) {
      reportFailure('lesson routing skipped', err);
    }
    if (complete) {
      const taskFiles = new Map(tasks.map((t) => [t.id, t.targetFiles]));
      draftAfterMining(root, store, taskFiles, complete)
        .catch((err) => reportFailure('lesson drafting skipped', err));
    }
  } catch (err) {
    reportFailure('lesson mining skipped', err);
  }
  return pruneWithRollup(root, plan);
}
