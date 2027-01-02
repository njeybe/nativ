// Shared types and plan helpers for the task use cases.
import fs from 'node:fs';
import { OVERRIDE_LIFTS, resolvePerson, resolveState, worktreeDirFor } from '../modules/state/index.js';
import type { MasterPlan, MasterPlanTask, TaskOverride, TaskOverrideAction } from '../modules/state/index.js';
import { resolveAgentId, planStore } from '../modules/plan/index.js';
import { appendEvent, cleanText } from '../modules/insights/index.js';
import type { TaskChangesFact } from '../modules/insights/index.js';
import type { JobRecord } from '../modules/gate/index.js';
import type { RuleFinding } from '../modules/guards/index.js';
import type { BlockResult } from './task-block.js';

/** Injected optional parts: a plan check (contracts) and a queue check (execution). */
export type PlanCheck = (plan: MasterPlan, task: MasterPlanTask, root: string) => string | null;
export type QueueOwnsLoop = (root: string) => boolean;

export const QUEUE_REFUSAL =
  'The queue runner is working through the plan. Stop it with nativ run stop, or watch it in the Studio.';

export interface Refused { ok: false; code: string; reason: string }
export const refused = (code: string, reason: string): Refused => ({ ok: false, code, reason });

export function findTask(plan: MasterPlan, taskId: string) {
  for (const milestone of plan.milestones) {
    const task = milestone.tasks.find((t) => t.id === taskId);
    if (task) return { task, milestone };
  }
  return null;
}

/** Edits the plan through the plan store; ctx.abort() leaves it unwritten. */
export function editPlan(root: string, fn: (plan: MasterPlan, ctx: { abort(): void }) => void) {
  return planStore.edit(root, (plan) => {
    let aborted = false;
    fn(plan, { abort: () => { aborted = true; } });
    return aborted ? 'aborted' : null;
  });
}

/** The task's worktree when it has one, so its start commit is that branch's HEAD. */
export function startCheckout(targetDir: string, taskId: string): string {
  const worktree = worktreeDirFor(resolveState(targetDir), taskId);
  return fs.existsSync(worktree) ? worktree : targetDir;
}

/** Appends a task lifecycle event; never throws, so it cannot change the command's result. */
export function emitTaskEvent(
  root: string,
  taskId: string,
  action: 'start' | 'complete' | 'block' | 'reclaim' | 'escalate',
  agent?: string,
  escalationType?: string,
  changes?: TaskChangesFact,
): void {
  try {
    const by = cleanText(agent ?? resolveAgentId());
    appendEvent(root, {
      v: 1,
      at: new Date().toISOString(),
      src: 'cli',
      lane: { id: `cli:${by ?? 'terminal'}` },
      task: { id: taskId, via: 'command' },
      kind: 'task',
      data: {
        action,
        ...(by ? { by } : {}),
        ...(escalationType ? { escalationType } : {}),
        ...(changes ? { changes } : {}),
      },
    });
  } catch {
    // Activity logging is best effort.
  }
}

/** Appends a wait open or close event; never throws. */
export function emitWaitEvent(
  root: string,
  taskId: string,
  what: 'question' | 'decision',
  phase: 'open' | 'close',
  ref: string,
): void {
  try {
    const by = cleanText(resolveAgentId());
    appendEvent(root, {
      v: 1,
      at: new Date().toISOString(),
      src: 'cli',
      lane: { id: `cli:${by ?? 'terminal'}` },
      task: { id: taskId, via: 'command' },
      kind: 'wait',
      data: { what, phase, ref },
    });
  } catch {
    // Activity logging is best effort.
  }
}

/** Appends a record of a human override to the task; call it inside the plan lock. */
export function recordOverride(task: MasterPlanTask, action: TaskOverrideAction, root: string): void {
  const by = resolvePerson(root);
  const entry: TaskOverride = {
    action, at: new Date().toISOString(), lifted: OVERRIDE_LIFTS[action], ...(by ? { by } : {}),
  };
  task.overrides = [...(task.overrides ?? []), entry];
}

export type GateAfter = 'passed' | 'failed' | 'not run';

export interface OverrideView extends TaskOverride {
  lifted: string;
  gateAfter: GateAfter;
}

/** Adds what each override lifted and how the gate went in the verify runs after it. */
export function describeOverrides(
  overrides: TaskOverride[],
  verifyRuns: Array<{ at: string; pass: boolean }>,
): OverrideView[] {
  return overrides.map((o) => {
    const later = verifyRuns.filter((r) => r.at > o.at);
    const last = later[later.length - 1];
    const gateAfter: GateAfter = !last ? 'not run' : last.pass ? 'passed' : 'failed';
    return { ...o, lifted: o.lifted ?? OVERRIDE_LIFTS[o.action], gateAfter };
  });
}

export interface CompleteInput {
  taskId: string;
  root: string;
  notes?: string;
  /** One plain sentence on what was achieved, stored as the task outcome. */
  result?: string;
  skipVerify?: boolean;
  timeout?: number;
  isolation?: 'none' | 'clean';
  /** True when a person at a terminal runs it, so --no-verify may override the integrity guard. */
  humanTerminal?: boolean;
  /** How long a full-suite check job is awaited; past it the result is pending. */
  waitMs?: number;
  /** Test seams for the background check job. */
  jobDeps?: GateJobDeps;
}

export interface GateJobDeps {
  isFullSuite?: (command: string | undefined) => boolean;
  start?: (job: JobRecord, jobsDir: string) => void | Promise<void>;
  pollMs?: number;
  isAlive?: (pid: number) => boolean;
}

export type VerificationNote =
  | {
    kind: 'passed'; elapsed: string; isolation: string; command: string; warnings: string[];
    /** Code-shape and drift text for stderr. */
    staticText?: string;
    acceptanceText?: string;
  }
  | { kind: 'skipped'; warn?: string; taskId: string; staticText?: string; warnings?: string[] }
  | { kind: 'bypassed'; taskId: string };

/** What the caller shows before the final outcome, in this order. */
export interface CompleteInfo {
  integrityOverride?: { taskId: string; details: string[] };
  verification?: VerificationNote;
  /** Suggestion for a criterion that states a rule; shown after the acceptance lines. */
  propertyHint?: string;
  /** Lines about the task's test changes; they warn and never fail the task. */
  testReview?: string[];
  lateNotFound?: string;
}

export interface IntegrityRefusal {
  taskId: string;
  message: string;
  findings: { rule: string; detail: string }[];
  comparedTo: string;
  baselineRef?: string;
  failures: number;
  maxThreshold: number;
  tripped: boolean;
  escalationId?: string;
  proposal?: { proposalId: string; command: string };
}

export type CompleteResult =
  | {
    ok: true;
    task: MasterPlanTask;
    info: CompleteInfo;
    milestone?: { id: string; next?: { id: string; name: string } };
    closed: string[];
  }
  | { ok: false; code: 'no_plan'; reason: string; path: string }
  | { ok: false; code: 'integrity'; reason: string; integrity: IntegrityRefusal }
  | { ok: false; code: 'aborted_early'; reason: string; exitCode?: number }
  | { ok: false; code: 'timeout'; taskId: string; reason: string; took: string; source: string; blocked?: BlockResult }
  | { ok: false; code: 'verify_failed'; reason: string; failure: VerifyFailure; blocked?: BlockResult }
  | { ok: false; code: 'pending'; pending: true; jobId: string; reason: string }
  | { ok: false; code: 'job_lost'; jobId: string; reason: string }
  | { ok: false; code: 'skip_blocked'; reason: string; status: string }
  | { ok: false; code: 'changed'; reason: string; info: CompleteInfo }
  | { ok: false; code: 'invalid_outcome'; reason: string }
  | (Refused & { code: 'not_found' | 'dropped' | 'blocked' | 'claim' | 'unreadable' | 'no_change' });

export interface VerifyFailure {
  taskId: string;
  exitCode?: number;
  phase?: string;
  command: string;
  stderr?: string;
  stdout?: string;
  error?: string;
  logFile?: string;
  status: string;
  /** Code-shape and drift text for stderr. */
  staticText?: string;
  ruleFindings?: RuleFinding[];
  acceptanceText?: string;
}

export { withoutBookkeeping } from '../modules/state/index.js';
