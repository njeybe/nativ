import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import {
  linkWorktreeAiDirectory,
  linkWorktreeNodeModules,
  safeUnlinkWorktreeAiDirectory,
  safeUnlinkWorktreeNodeModules,
} from './root-resolver.js';
import { execText, resolveState, runSync, worktreeDirFor } from '../modules/state/index.js';

export interface WorktreeMergeOutcome {
  merged: boolean;
  /** The agent left uncommitted changes; they were committed on the agent branch before merging. */
  committedPendingWork: boolean;
  /** Commit created for the pending work, when there was any. */
  pendingCommit: string | null;
  /** The worktree directory and agent branch were removed (only after a successful merge). */
  cleanedUp: boolean;
  message: string;
}

export class WorktreeMergeError extends Error {
  constructor(
    message: string,
    /** True when the worktree and agent branch were left in place with all work intact. */
    readonly workPreserved: boolean,
  ) {
    super(message);
    this.name = 'WorktreeMergeError';
  }
}

function git(cwd: string, args: string[]): { ok: boolean; out: string } {
  const res = spawnSync('git', args, { cwd, encoding: 'utf8', windowsHide: true, maxBuffer: 64 * 1024 * 1024 });
  return { ok: res.status === 0, out: `${res.stdout ?? ''}${res.stderr ?? ''}`.trim() };
}

function remount(worktreeDir: string, rootDir: string): void {
  if (resolveState(rootDir).mode === 'legacy') linkWorktreeAiDirectory(worktreeDir, rootDir);
  linkWorktreeNodeModules(worktreeDir, rootDir);
}

function commitWorktreeChanges(worktreeDir: string, taskId: string): string | null {
  const status = git(worktreeDir, ['status', '--porcelain']);
  if (!status.ok) throw new WorktreeMergeError(`Could not read the worktree status: ${status.out}`, true);
  if (!status.out) return null;
  const add = git(worktreeDir, ['add', '-A']);
  const commit = add.ok
    ? git(worktreeDir, [
      'commit', '-m', `chore(agent): commit uncommitted work from ${taskId}`,
      '-m', 'Recorded by nativ before merging the verified worktree.',
    ])
    : add;
  if (!commit.ok) {
    throw new WorktreeMergeError(
      `Could not commit the agent's uncommitted changes, so nothing was merged or removed: ${commit.out}`,
      true,
    );
  }
  return git(worktreeDir, ['rev-parse', 'HEAD']).out || null;
}

/**
 * Commits the agent's uncommitted work on its branch and returns the new commit, or null when there
 * is none or the task has no worktree. The .ai and node_modules links are never staged, and they are
 * put back before this returns or throws.
 */
export function commitPendingWork(rootDir: string, taskId: string): string | null {
  const worktreeDir = worktreeDirFor(resolveState(rootDir), taskId);
  if (!fs.existsSync(path.join(worktreeDir, '.git'))) return null;
  safeUnlinkWorktreeNodeModules(worktreeDir);
  safeUnlinkWorktreeAiDirectory(worktreeDir);
  try {
    return commitWorktreeChanges(worktreeDir, taskId);
  } finally {
    remount(worktreeDir, rootDir);
  }
}

// The checked commit must already contain the branch as it is now, or the check is out of date.
function refuseIfMoved(rootDir: string, branch: string, prepared: string): void {
  if (git(rootDir, ['merge-base', '--is-ancestor', branch, prepared]).ok) return;
  throw new WorktreeMergeError(
    `${branch} changed while its combined result was checked, so nothing was merged. Run the merge again.`,
    true,
  );
}

/**
 * Merges `agent/task-<id>` back into the current branch without ever losing agent work:
 *
 * 1. Uncommitted changes in the worktree are committed on the agent branch first — the
 *    verification gatekeeper checked the working tree, so that state is what gets merged.
 * 2. The branch is merged. On failure (e.g. conflicts) the merge is aborted and the
 *    worktree and branch are left exactly as they were.
 * 3. Only after a successful merge is the worktree removed and the (now merged) branch
 *    deleted with the safe `-d`.
 *
 * With `prepared`, the merge fast-forwards to that already checked commit instead, and refuses
 * when the branch no longer lies inside it.
 *
 * Git hooks run normally; a failing hook stops the merge with the work preserved.
 */
export function mergeAgentWorktree(
  rootDir: string,
  taskId: string,
  options: { intoDir?: string; prepared?: string } = {},
): WorktreeMergeOutcome {
  const mergeDir = options.intoDir ?? rootDir;
  const loc = resolveState(rootDir);
  const worktreeDir = worktreeDirFor(loc, taskId);
  const branch = `agent/task-${taskId}`;
  const hasWorktree = fs.existsSync(path.join(worktreeDir, '.git'));

  if (!git(rootDir, ['rev-parse', '--verify', '--quiet', `refs/heads/${branch}`]).ok) {
    throw new WorktreeMergeError(`Branch ${branch} does not exist; nothing to merge.`, false);
  }

  const pendingCommit = commitPendingWork(rootDir, taskId);
  if (options.prepared !== undefined) refuseIfMoved(rootDir, branch, options.prepared);

  const merge = options.prepared !== undefined
    ? git(mergeDir, ['merge', '--ff-only', options.prepared])
    : git(mergeDir, ['merge', branch, '--no-edit']);
  if (!merge.ok) {
    // Leave the main checkout as it was rather than half-merged.
    if (git(mergeDir, ['rev-parse', '--verify', '--quiet', 'MERGE_HEAD']).ok) git(mergeDir, ['merge', '--abort']);
    const conflict = /CONFLICT|Automatic merge failed/i.test(merge.out);
    const kind = conflict ? 'Merge conflict' : 'Merge failed';
    throw new WorktreeMergeError(
      `${kind}; the worktree and ${branch} were kept with all work committed. ${merge.out}`,
      true,
    );
  }

  let cleanedUp = true;
  if (hasWorktree) {
    // The links were put back after the commit; unlink them so the removal never follows them.
    safeUnlinkWorktreeNodeModules(worktreeDir);
    safeUnlinkWorktreeAiDirectory(worktreeDir);
    // Everything is committed and merged, so a plain remove succeeds; --force only clears ignored build output.
    if (!git(rootDir, ['worktree', 'remove', worktreeDir]).ok) {
      const leftover = git(worktreeDir, ['status', '--porcelain']);
      if (leftover.ok && !leftover.out) git(rootDir, ['worktree', 'remove', '--force', worktreeDir]);
    }
    git(rootDir, ['worktree', 'prune']);
  }
  // A directory without git metadata may still hold files nobody committed: report it, never delete it.
  if (fs.existsSync(worktreeDir)) cleanedUp = false;
  if (!git(mergeDir, ['branch', '-d', branch]).ok) cleanedUp = false;

  return {
    merged: true,
    committedPendingWork: pendingCommit !== null,
    pendingCommit,
    cleanedUp,
    message:
      `Merged ${branch}` +
      (pendingCommit ? ' (uncommitted agent work was committed first)' : '') +
      (cleanedUp ? '' : '; the worktree or branch could not be removed and was left in place'),
  };
}

// Git drops a branch's config section along with the branch, so the start commit lives there.
const startKey = (branch: string): string => `branch.${branch}.nativStart`;

/** Records the commit an agent branch started from; without one, the branch's current commit. */
export function saveWorktreeStart(rootDir: string, branch: string, commit?: string): void {
  const ref = `refs/heads/${branch}`;
  const start = commit ?? execText('git', ['rev-parse', '--verify', ref], { cwd: rootDir }).trim();
  execText('git', ['config', startKey(branch), start], { cwd: rootDir });
}

/** The commit a task's worktree started from, or null when none was recorded. */
export function worktreeStart(rootDir: string, branch: string): string | null {
  const res = runSync('git', ['config', '--get', startKey(branch)], { cwd: rootDir, encoding: 'utf8' });
  if (res.status === 1) return null; // git exits 1 when the key is not set
  if (res.status !== 0) throw new Error(`Could not read the start commit of ${branch}: ${res.stderr.trim()}`);
  return res.stdout.trim();
}
