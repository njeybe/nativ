// Merges a task only after its combined result passes every check, and sends a clash back to the agent.
import fs from 'node:fs';
import path from 'node:path';
import type { MasterPlanTask } from '../modules/state/index.js';
import {
  execText, resolveGitHead, resolveState, runSync, statePath, withFileLock, worktreeDirFor, type LockOptions,
} from '../modules/state/index.js';
import {
  addMerge, createJob, listJobs, mergesPath, treeFingerprint, updateJob, type JobRecord, type MergeCheck,
  type MergeRecord,
} from '../modules/gate/index.js';
import { planStore } from '../modules/plan/index.js';
import {
  commitPendingWork, mergeAgentWorktree, WorktreeMergeError, worktreeStart, type WorktreeMergeOutcome,
} from '../core/worktree-merge.js';
import { checkCombined, type CheckProgress, type CombinedFailure } from './combined-check.js';
import { sendBack, type ClashOutcome } from './clash-send-back.js';

export type { ClashOutcome } from './clash-send-back.js';

export interface MergeCheckedOptions {
  /** The receiving checkout, such as a milestone worktree; the project root when not given. */
  intoDir?: string;
  /** Skips every check and still records the merge. */
  force?: boolean;
  /** Told before each check, in plain words. */
  progress?: (text: string) => void;
}

/** A merge that went through; `combined` is set when the combined result was checked first. */
export interface MergedOutcome extends WorktreeMergeOutcome {
  combined?: { commit: string; checks: MergeCheck[] };
}

export type CheckedMergeOutcome = MergedOutcome | ClashOutcome;

interface Ctx {
  rootDir: string;
  taskId: string;
  intoDir: string;
  task: MasterPlanTask | null;
  progress?: (text: string) => void;
}

interface TreeState {
  commit: string;
  fingerprint: string;
}

const MERGE_LOCK = { stale: 60_000, retries: { retries: 7200, factor: 1, minTimeout: 1000, maxTimeout: 1000 } };
const MAX_RESTARTS = 3;
const PENDING_NOTE = ' (uncommitted agent work was committed first)';
const VERIFIED = 'verified: ';
const branchOf = (taskId: string): string => `agent/task-${taskId}`;

/** Runs fn while no other merge of this project runs, in this process or another. */
export async function withMergeLock<T>(
  rootDir: string, fn: () => Promise<T> | T, options: LockOptions = MERGE_LOCK,
): Promise<T> {
  try {
    return await withFileLock(mergesPath(rootDir), fn, options);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ELOCKED') throw err;
    throw new WorktreeMergeError(
      'Another merge in this project has been running for two hours. Try again when it has ended.',
      true,
    );
  }
}

const git = (cwd: string, args: string[]): string => execText('git', args, { cwd }).trim();
const headOf = (dir: string): string => git(dir, ['rev-parse', 'HEAD']);
const tipOf = (rootDir: string, taskId: string): string =>
  git(rootDir, ['rev-parse', '--verify', `refs/heads/${branchOf(taskId)}`]);
const isAncestor = (rootDir: string, commit: string, of: string): boolean =>
  runSync('git', ['merge-base', '--is-ancestor', commit, of], { cwd: rootDir, encoding: 'utf8' }).status === 0;

function branchExists(rootDir: string, branch: string): boolean {
  const ref = `refs/heads/${branch}`;
  return runSync('git', ['rev-parse', '--verify', '--quiet', ref], { cwd: rootDir, encoding: 'utf8' }).status === 0;
}

// The commit the task and the receiving checkout both grew from: merged work since the start lies after it.
function baseOf(rootDir: string, taskId: string, target: string): string {
  const branch = branchOf(taskId);
  return git(rootDir, ['merge-base', worktreeStart(rootDir, branch) ?? branch, target]);
}

// The receiving branch's name for a message; a detached checkout has none.
function receivingName(dir: string): string {
  const res = runSync('git', ['symbolic-ref', '--short', '-q', 'HEAD'], { cwd: dir, encoding: 'utf8' });
  return res.status === 0 ? res.stdout.trim() : 'The receiving checkout';
}

// The task from the live plan; null for a task that is archived or was never declared.
function taskNamed(rootDir: string, taskId: string): MasterPlanTask | null {
  const plan = planStore.readPlan(rootDir);
  const hit = plan ? planStore.findTask(plan, taskId) : null;
  return hit ? hit.task : null;
}

function worktreeState(dir: string): TreeState | null {
  if (!fs.existsSync(path.join(dir, '.git'))) return null;
  const commit = resolveGitHead(dir);
  return commit ? { commit, fingerprint: treeFingerprint(dir) } : null;
}

function newestVerified(rootDir: string, taskId: string): JobRecord | undefined {
  const jobsDir = statePath(resolveState(rootDir), 'jobsDir');
  return listJobs(jobsDir)
    .filter((job) => job.taskId === taskId && job.status === 'passed' && job.command.startsWith(VERIFIED))
    .at(-1);
}

const sameTree = (job: JobRecord, state: TreeState): boolean =>
  job.commit === state.commit && job.fingerprint === state.fingerprint;

// The same record a passing check writes (recordVerifiedJob in task-gate), for the commit the work became.
function recordVerified(rootDir: string, verified: JobRecord, state: TreeState): void {
  const jobsDir = statePath(resolveState(rootDir), 'jobsDir');
  const job = createJob(jobsDir, {
    root: rootDir, taskId: verified.taskId, command: verified.command, timeoutMs: 0, ...state,
  });
  updateJob(jobsDir, job.id, { status: 'passed', exitCode: 0, finishedAt: Date.now() });
}

// Commits the agent's uncommitted work. When the newest passed check ran on exactly that work, the new commit
// gets the same record, so a refused merge can run again without a changed-after-check refusal.
function commitPending(rootDir: string, taskId: string): string | null {
  const dir = worktreeDirFor(resolveState(rootDir), taskId);
  const before = worktreeState(dir);
  const pending = commitPendingWork(rootDir, taskId);
  const after = pending ? worktreeState(dir) : null;
  const verified = newestVerified(rootDir, taskId);
  if (before && after && verified && sameTree(verified, before)) recordVerified(rootDir, verified, after);
  return pending;
}

// The record is written before the branch moves; a record that cannot be saved stops the merge.
function saveRecord(rootDir: string, record: MergeRecord): void {
  try {
    addMerge(rootDir, record);
  } catch (err) {
    const why = (err as Error).message;
    throw new WorktreeMergeError(`The merge record could not be saved, so nothing was merged: ${why}`, true);
  }
}

// An archived or undeclared task has no check to repeat, so its record has no command.
function mergeRecord(
  ctx: Ctx, base: string, target: string, commit: string, extra: Partial<MergeRecord> = {},
): MergeRecord {
  return {
    at: new Date().toISOString(), taskId: ctx.taskId, branch: branchOf(ctx.taskId), base, target, commit,
    outcome: 'merged', command: ctx.task?.verificationCommand ?? '', verifyTimeoutMs: ctx.task?.verifyTimeoutMs,
    ...extra,
  };
}

// Pending work is committed before the core merge runs, so its message would miss the note.
function withPending(
  taskId: string, outcome: WorktreeMergeOutcome, pending: string | null,
): WorktreeMergeOutcome {
  const committed = { committedPendingWork: pending !== null, pendingCommit: pending };
  if (pending === null || outcome.message.includes(PENDING_NOTE)) return { ...outcome, ...committed };
  const opening = `Merged ${branchOf(taskId)}`;
  const message = outcome.message.replace(opening, `${opening}${PENDING_NOTE}`);
  return { ...outcome, ...committed, message };
}

// A merge with no check: nothing merged since the start, the branch already in, or --force.
function mergeUnchecked(ctx: Ctx, pending: string | null, base: string, target: string): MergedOutcome {
  saveRecord(ctx.rootDir, mergeRecord(ctx, base, target, tipOf(ctx.rootDir, ctx.taskId)));
  const merged = mergeAgentWorktree(ctx.rootDir, ctx.taskId, { intoDir: ctx.intoDir });
  return withPending(ctx.taskId, merged, pending);
}

// A timeout or a check that fails without the other side stops the merge; a clash is recorded, then sent back.
async function refuse(ctx: Ctx, base: string, target: string, f: CombinedFailure): Promise<ClashOutcome> {
  if (f.kind === 'timeout') {
    const why = `The check \`${f.command}\` ran out of time on the combined result, so nothing was merged.`;
    throw new WorktreeMergeError(`${why} Run the merge again.`, true);
  }
  if (f.kind === 'not_a_clash') {
    throw new WorktreeMergeError(
      `The check \`${f.command}\` fails even without combining, in a fresh checkout of the ${f.freshOn}, `
      + 'so nothing was merged. Fix that first, or merge with --force.',
      true,
    );
  }
  const record = mergeRecord(ctx, base, target, f.commit, { outcome: 'clash', clash: f.clash, checks: f.checks });
  saveRecord(ctx.rootDir, record);
  return sendBack(ctx.rootDir, ctx.taskId, base, f);
}

// Checks the combined result, records it, and moves the receiving checkout onto it.
async function checkAndMerge(
  ctx: Ctx, pending: string | null, base: string, target: string, restarts: number,
): Promise<CheckedMergeOutcome> {
  const { task } = ctx;
  if (!task) {
    const why = `Task [${ctx.taskId}] is not declared in the master plan, so it cannot be checked.`;
    throw new WorktreeMergeError(why, true);
  }
  const progress: CheckProgress = (command, merged) => ctx.progress?.(
    `Checking the combined result with ${merged} merged task(s): \`${command}\``,
  );
  const outcome = await checkCombined(ctx.rootDir, { task, base, target, intoDir: ctx.intoDir }, progress);
  if (!outcome.ok) return refuse(ctx, base, target, outcome);
  saveRecord(ctx.rootDir, mergeRecord(ctx, base, target, outcome.commit, { checks: outcome.checks }));
  try {
    const merged = mergeAgentWorktree(ctx.rootDir, ctx.taskId, { intoDir: ctx.intoDir, prepared: outcome.commit });
    const combined = { commit: outcome.commit, checks: outcome.checks };
    return { ...withPending(ctx.taskId, merged, pending), combined };
  } catch (err) {
    if (headOf(ctx.intoDir) === target) throw err;
    if (restarts >= MAX_RESTARTS) {
      const msg = `${receivingName(ctx.intoDir)} kept moving while the merge was checked. Run the merge again.`;
      throw new WorktreeMergeError(msg, true);
    }
    return mergeOrCheck(ctx, pending, restarts + 1);
  }
}

// The merge for the receiving checkout's current commit: no check when nothing merged since the start.
async function mergeOrCheck(ctx: Ctx, pending: string | null, restarts: number): Promise<CheckedMergeOutcome> {
  const target = headOf(ctx.intoDir);
  const base = baseOf(ctx.rootDir, ctx.taskId, target);
  if (target === base || isAncestor(ctx.rootDir, tipOf(ctx.rootDir, ctx.taskId), target)) {
    return mergeUnchecked(ctx, pending, base, target);
  }
  return checkAndMerge(ctx, pending, base, target, restarts);
}

/**
 * Merges the task's branch into the receiving checkout only after its combined result passed every check.
 * The caller holds the merge lock. A refused merge moves nothing; a clash sends the task back.
 */
export async function mergeChecked(
  rootDir: string, taskId: string, options: MergeCheckedOptions = {},
): Promise<CheckedMergeOutcome> {
  const branch = branchOf(taskId);
  if (!branchExists(rootDir, branch)) {
    throw new WorktreeMergeError(`Branch ${branch} does not exist; nothing to merge.`, false);
  }
  const pending = commitPending(rootDir, taskId);
  const ctx: Ctx = {
    rootDir,
    taskId,
    intoDir: options.intoDir ?? rootDir,
    task: taskNamed(rootDir, taskId),
    progress: options.progress,
  };
  if (!options.force) return mergeOrCheck(ctx, pending, 0);
  const target = headOf(ctx.intoDir);
  return mergeUnchecked(ctx, pending, baseOf(rootDir, taskId, target), target);
}
