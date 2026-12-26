import {
  worktreeCreate, worktreeList, worktreeMerge, worktreeRemove, type WorktreeOutcome,
} from '../modules/execution/index.js';
import { resolveProjectRoot } from '../modules/state/index.js';
import { shrinkMergedTask } from '../modules/app/index.js';

export type {
  WorktreeCreateOptions, WorktreeCreateResult, WorktreeInfo, WorktreeMergeOptions, WorktreeMergeResult,
  WorktreeRemoveOptions,
} from '../modules/execution/index.js';

// Prints what an action returned, then hands back its result.
function show<T>(outcome: WorktreeOutcome<T>): T {
  outcome.lines.forEach((l) => (l.err ? console.error(l.text) : console.log(l.text)));
  if (outcome.failed) process.exitCode = 1;
  return outcome.result;
}

export async function runWorktreeCreate(...a: Parameters<typeof worktreeCreate>) {
  return show(await worktreeCreate(...a));
}

export async function runWorktreeList(...a: Parameters<typeof worktreeList>) {
  return show(await worktreeList(...a));
}

export async function runWorktreeMerge(...a: Parameters<typeof worktreeMerge>) {
  const result = show(await worktreeMerge(...a));
  if (result?.merged) await shrinkMergedTask(resolveProjectRoot(a[1]), a[0]);
  return result;
}

export async function runWorktreeRemove(...a: Parameters<typeof worktreeRemove>) {
  return show(await worktreeRemove(...a));
}
