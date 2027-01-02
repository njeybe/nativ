// Sends a clashing task back: it goes to pending or blocked, and the agent's worktree gets the combined code.
import fs from 'node:fs';
import path from 'node:path';
import type { MasterPlan, MasterPlanMilestone } from '../modules/state/index.js';
import {
  PlanSaveError, linkWorktreeAiDirectory, linkWorktreeNodeModules, resolveState, runSync,
  safeUnlinkWorktreeAiDirectory, safeUnlinkWorktreeNodeModules, worktreeDirFor,
} from '../modules/state/index.js';
import { digestFailure, loadMerges, type VerificationResult } from '../modules/gate/index.js';
import { planStore } from '../modules/plan/index.js';
import { saveWorktreeStart, WorktreeMergeError } from '../core/worktree-merge.js';
import type { CombinedFailure } from './combined-check.js';
import { clashIds, ONE_OF } from './find-clash.js';

/** A merge a clash refused: nothing moved, and the task is back with the agent. */
export interface ClashOutcome {
  merged: false;
  clash: string;
  command: string;
  message: string;
  /** The last lines of the failing check's output. */
  output: string[];
}

type ClashFailure = Extract<CombinedFailure, { kind: 'clash' }>;
/** The task after a clash: sent back to pending, blocked, or left alone because it is not completed. */
type SentBack = 'pending' | 'blocked' | 'unchanged';
/** What the agent's worktree holds after a clash. */
type WorktreeResult = { state: 'moved' } | { state: 'stuck'; reason: string } | { state: 'no_folder' };

const CLASH_LIMIT = 3;
const OUTPUT_LINES = 20;
const NOTHING_TO_SEND = 'The task is not completed, so nothing was sent back.';
const branchOf = (taskId: string): string => `agent/task-${taskId}`;

// The last lines of a failing check's output, from the digest the failure report keeps.
function outputOf(rootDir: string, taskId: string, result: VerificationResult): string[] {
  const digest = digestFailure(rootDir, taskId, result);
  const lines = `${digest.stdout}\n${digest.stderr}`.split('\n').filter((line) => line.trim() !== '');
  return lines.slice(-OUTPUT_LINES);
}

// A merged task is named with its title, and so is each task that arrived with it; other changes stay as they are.
function clashName(rootDir: string, clash: string): string {
  const ids = clashIds(clash);
  if (ids.length === 0) return clash;
  const plan = planStore.readPlan(rootDir);
  const titled = ids.map((id) => titledTask(plan, id));
  return ids.length === 1 ? titled[0] : `${ONE_OF}${titled.join(', ')}`;
}

function titledTask(plan: MasterPlan | null, taskId: string): string {
  const hit = plan ? planStore.findTask(plan, taskId) : null;
  return hit ? `${taskId} (${hit.task.title})` : taskId;
}

// Clashes of this task against the same base; the third one blocks it.
const clashCount = (rootDir: string, taskId: string, base: string): number =>
  loadMerges(rootDir).filter((r) => r.taskId === taskId && r.outcome === 'clash' && r.base === base).length;

function reopenMilestone(plan: MasterPlan, milestone: MasterPlanMilestone): void {
  if (milestone.status !== 'completed') return;
  milestone.status = 'in_progress';
  plan.overallStatus = 'in_progress';
  plan.activeMilestoneId = milestone.id;
}

// Sends a completed task back to pending, or blocks it, with the clash in front of its notes.
function sendBackInPlan(plan: MasterPlan, taskId: string, clash: string, blocked: boolean): SentBack {
  const hit = planStore.findTask(plan, taskId);
  if (hit?.task.status !== 'completed') return 'unchanged';
  const { task, milestone } = hit;
  task.status = blocked ? 'blocked' : 'pending';
  delete task.completedAt;
  delete task.claimedBy;
  delete task.claimedAt;
  task.notes = `${clash} ${task.notes ?? ''}`.trim();
  reopenMilestone(plan, milestone);
  return blocked ? 'blocked' : 'pending';
}

// Writes the change under the plan lock. A task that is not completed is left as it is ('unchanged').
async function reopenTask(rootDir: string, taskId: string, clash: string, blocked: boolean): Promise<SentBack> {
  let sent: SentBack = 'unchanged';
  const result = await planStore.edit(rootDir, (plan) => {
    sent = sendBackInPlan(plan, taskId, clash, blocked);
    return sent === 'unchanged' ? NOTHING_TO_SEND : null;
  }).catch((err: unknown) => {
    if (!(err instanceof PlanSaveError)) throw err;
    const stays = `${taskId} still says completed because the plan could not be saved`;
    const text = `${clash} Nothing was merged, but ${stays}: ${err.reason}. Fix the cause and merge again.`;
    throw new PlanSaveError(err.cause, text);
  });
  if (!result.ok && result.reason !== NOTHING_TO_SEND) {
    const why = `${clash} Nothing was merged, but ${taskId} could not be updated: ${result.reason}`;
    throw new WorktreeMergeError(why, true);
  }
  return sent;
}

function remount(dir: string, rootDir: string): void {
  if (resolveState(rootDir).mode === 'legacy') linkWorktreeAiDirectory(dir, rootDir);
  linkWorktreeNodeModules(dir, rootDir);
}

// Puts the agent's worktree on the combined commit, so the agent sees the code it must fix.
function moveWorktree(rootDir: string, taskId: string, base: string, commit: string): WorktreeResult {
  const dir = worktreeDirFor(resolveState(rootDir), taskId);
  saveWorktreeStart(rootDir, branchOf(taskId), base);
  if (!fs.existsSync(path.join(dir, '.git'))) return { state: 'no_folder' };
  safeUnlinkWorktreeNodeModules(dir);
  safeUnlinkWorktreeAiDirectory(dir);
  try {
    const res = runSync('git', ['merge', '--ff-only', commit], { cwd: dir, encoding: 'utf8' });
    if (res.status === 0) return { state: 'moved' };
    return { state: 'stuck', reason: `${res.stdout}${res.stderr}`.replace(/\s+/g, ' ').trim() };
  } finally {
    remount(dir, rootDir);
  }
}

// What the agent's worktree holds: the combined code only after a clean move.
function worktreeNote(wt: WorktreeResult): string {
  if (wt.state === 'moved') return 'its worktree now holds the combined code';
  if (wt.state === 'stuck') return `its worktree could not take the combined code (${wt.reason})`;
  return 'it has no worktree folder, so there is no combined code to fix there';
}

// The message for the agent or the owner: where the task stands, then what to do next.
function clashMessage(clash: string, taskId: string, sent: SentBack, wt: WorktreeResult): string {
  const note = worktreeNote(wt);
  const fix = wt.state === 'moved' ? 'fix it there' : 'fix it';
  const next = `${fix}, complete it and merge again.`;
  if (sent === 'blocked') {
    const release = `A person releases it with \`nativ task start ${taskId} --force\` in a terminal.`;
    return `${clash} Nothing was merged. ${taskId} is blocked after three clashes. ${release} Also ${note}: ${next}`;
  }
  const state = sent === 'pending' ? 'is back to pending' : 'stays in progress';
  return `${clash} Nothing was merged. ${taskId} ${state} and ${note}: ${next}`;
}

function clashText(rootDir: string, f: ClashFailure): string {
  const command = `\`${f.command}\``;
  const named = clashName(rootDir, f.clash);
  return `Combined with the work merged since it started, ${command} fails. It clashes with ${named}.`;
}

/**
 * Sends a clash back: the task is sent back, then the agent's worktree gets the combined code.
 * The caller has recorded the clash already, so the clash count of this base includes it.
 */
export async function sendBack(
  rootDir: string, taskId: string, base: string, f: ClashFailure,
): Promise<ClashOutcome> {
  const blocked = clashCount(rootDir, taskId, base) >= CLASH_LIMIT;
  const clash = clashText(rootDir, f);
  const sent = await reopenTask(rootDir, taskId, clash, blocked);
  const worktree = moveWorktree(rootDir, taskId, base, f.commit);
  return {
    merged: false,
    clash: f.clash,
    command: f.command,
    message: clashMessage(clash, taskId, sent, worktree),
    output: outputOf(rootDir, taskId, f.result),
  };
}
