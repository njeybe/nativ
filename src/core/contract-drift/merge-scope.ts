// The drift gate for merging a task worktree: drift in the files the task's branch changed.
import fs from 'node:fs';
import { execText, resolveState, worktreeDirFor } from '../../modules/state/index.js';
import { contractDriftGate, type DriftGate } from './drift.js';

function gitLines(cwd: string, args: string[]): string[] {
  try {
    const out = execText('git', args, { cwd, stdio: ['ignore', 'pipe', 'ignore'] });
    return out.split('\n').map((l) => l.trimEnd()).filter(Boolean);
  } catch {
    return [];
  }
}

/** Files changed on the agent branch since it left the checked-out branch, plus uncommitted work. */
export function branchChangedFiles(rootDir: string, worktreeDir: string, branch: string): string[] {
  const files = new Set(gitLines(rootDir, ['diff', '--name-only', `HEAD...${branch}`]));
  if (fs.existsSync(worktreeDir)) {
    for (const line of gitLines(worktreeDir, ['status', '--porcelain', '-uall'])) {
      const name = line.slice(3).split(' -> ').pop();
      if (name) files.add(name.replace(/^"|"$/g, ''));
    }
  }
  return [...files];
}

/** Gate for `worktree merge`, checked in the task's worktree; null when off, no worktree, or nothing changed. */
export function mergeDriftGate(rootDir: string, taskId: string, targetFiles: string[] = []): DriftGate | null {
  const worktreeDir = worktreeDirFor(resolveState(rootDir), taskId);
  // Without the worktree the branch's code is not on disk; checking the main tree would judge the wrong code.
  if (!fs.existsSync(worktreeDir)) return null;
  const changed = branchChangedFiles(rootDir, worktreeDir, `agent/task-${taskId}`);
  const scope = [...new Set([...targetFiles, ...changed])];
  if (!scope.length) return null;
  return contractDriftGate(worktreeDir, { scope });
}
