import pc from 'picocolors';
import { execText, resolveProjectRoot, resolveState, taskOfWorktree } from '../modules/state/index.js';
import { Out, isGitRepo, type WorktreeOutcome } from './worktree-actions.js';

export interface WorktreeInfo {
  path: string;
  head: string;
  branch: string;
  isAgentWorktree: boolean;
  taskId?: string;
}

export async function worktreeList(
  targetDirArg?: string,
  options: { json?: boolean } = {},
): Promise<WorktreeOutcome<WorktreeInfo[]>> {
  const o = new Out();
  const rootDir = resolveProjectRoot(targetDirArg);

  if (!isGitRepo(rootDir)) {
    if (options.json) {
      o.log(JSON.stringify({ success: false, error: 'Not a git repository' }, null, 2));
    } else {
      o.err(pc.red(`\n✖ Not a git repository: ${rootDir}\n`));
    }
    o.failed = true;
    return o.done([]);
  }

  try {
    const raw = execText('git', ['worktree', 'list', '--porcelain'], { cwd: rootDir });
    const worktrees: WorktreeInfo[] = [];
    const loc = resolveState(rootDir);

    const blocks = raw.trim().split('\n\n');
    for (const block of blocks) {
      const lines = block.split('\n');
      let wtPath = '';
      let head = '';
      let branch = '';

      for (const line of lines) {
        if (line.startsWith('worktree ')) wtPath = line.substring(9).trim();
        else if (line.startsWith('HEAD ')) head = line.substring(5).trim();
        else if (line.startsWith('branch ')) branch = line.substring(7).trim().replace('refs/heads/', '');
      }

      if (wtPath) {
        const isAgent = taskOfWorktree(loc, wtPath) !== null || branch.startsWith('agent/task-');
        const match = branch.match(/^agent\/task-(.+)$/);
        worktrees.push({
          path: wtPath,
          head,
          branch: branch || 'detached',
          isAgentWorktree: isAgent,
          taskId: match ? match[1] : undefined,
        });
      }
    }

    if (options.json) {
      o.log(JSON.stringify(worktrees, null, 2));
      return o.done(worktrees);
    }

    o.log(pc.bold(pc.cyan('\n🌿 Active Git Worktrees:')));
    worktrees.forEach((wt, index) => {
      if (wt.isAgentWorktree) {
        o.log(pc.green(`  ▶ [${wt.taskId || 'agent'}] `) + pc.white(wt.branch) + pc.dim(` (${wt.path})`));
      } else {
        // git always lists the main worktree first; any other non-agent entry was added outside nativ.
        o.log(pc.dim(`  • [${index === 0 ? 'main' : 'linked'}] `) + pc.white(wt.branch) + pc.dim(` (${wt.path})`));
      }
    });
    o.log();
    return o.done(worktrees);
  } catch (err: any) {
    if (options.json) {
      o.log(JSON.stringify({ success: false, error: err.message }, null, 2));
    } else {
      o.err(pc.red(`\n✖ Failed to list worktrees: ${err.message}\n`));
    }
    o.failed = true;
    return o.done([]);
  }
}
