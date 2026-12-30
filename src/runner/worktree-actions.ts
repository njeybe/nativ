import fs from 'node:fs';
import path from 'node:path';
import pc from 'picocolors';
import type { MasterPlan } from '../modules/state/index.js';
import {
  execText,
  runSync,
  resolveProjectRoot,
  resolveState,
  worktreeDirFor,
  linkWorktreeAiDirectory,
  safeUnlinkWorktreeAiDirectory,
  linkWorktreeNodeModules,
  safeUnlinkWorktreeNodeModules,
} from '../modules/state/index.js';
import { planStore } from '../modules/plan/index.js';
import { saveWorktreeStart } from '../core/worktree-merge.js';

export { worktreeList, type WorktreeInfo } from './worktree-list.js';

// The .ai junction exists only in legacy mode; external state is found through git config.
function mountAi(external: boolean, worktreeDir: string, rootDir: string): boolean {
  return external ? false : linkWorktreeAiDirectory(worktreeDir, rootDir);
}

export function isGitRepo(targetDir: string): boolean {
  try {
    execText('git', ['rev-parse', '--is-inside-work-tree'], { cwd: targetDir, stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

export function loadPlan(rootDir: string): MasterPlan | null {
  return planStore.readPlan(rootDir);
}

/** One output line; err lines belong on stderr. */
export interface OutLine { text: string; err?: boolean }

/** What an action returns: its result, the lines it would print and whether it failed. */
export interface WorktreeOutcome<T> { result: T; lines: OutLine[]; failed: boolean }

export class Out {
  lines: OutLine[] = [];
  failed = false;
  log(text = ''): void { this.lines.push({ text }); }
  err(text = ''): void { this.lines.push({ text, err: true }); }
  done<T>(result: T): WorktreeOutcome<T> { return { result, lines: this.lines, failed: this.failed }; }
}

/** Runs git; in text mode its own output becomes lines, as the terminal showed it before. */
export function runGit(o: Out, cmd: string, cwd: string, json?: boolean): void {
  if (json) {
    execText(cmd, [], { cwd, shell: true });
    return;
  }
  const res = runSync(cmd, [], { cwd, shell: true, encoding: 'utf8' });
  const trim = (t: string) => t.replace(/\n$/, '');
  if (res.stdout) o.log(trim(res.stdout));
  if (res.stderr) o.err(trim(res.stderr));
  if (res.status !== 0) throw new Error(`Command failed: ${cmd}`);
}

/** Refuses an empty id, and an id missing from the plan when there is one. Fills o on refusal. */
export function checkTaskId(o: Out, rootDir: string, taskId: string, json?: boolean): boolean {
  const plan = loadPlan(rootDir);
  const empty = !taskId || taskId.trim() === '';
  const undeclared = !empty && plan !== null
    && !plan.milestones.some((m) => m.tasks.some((t) => t.id === taskId));
  if (!empty && !undeclared) return true;
  const msg = empty
    ? 'Task id is empty. Pass a task id declared in the plan.'
    : `Task [${taskId}] is not declared in the master plan.`;
  if (json) {
    o.log(JSON.stringify({ success: false, error: msg }, null, 2));
  } else {
    o.err(pc.red(`\n✖ ${msg}\n`));
  }
  o.failed = true;
  return false;
}

export interface WorktreeRemoveResult {
  success: boolean;
  taskId: string;
  branch: string;
  removed: boolean;
  message: string;
}

export interface WorktreeCreateOptions {
  json?: boolean;
}

export interface WorktreeCreateResult {
  success: boolean;
  taskId: string;
  branch: string;
  worktreeDir: string;
  aiMounted: boolean;
  message: string;
}

export async function worktreeCreate(
  taskId: string,
  targetDirArg?: string,
  options: WorktreeCreateOptions = {}
): Promise<WorktreeOutcome<WorktreeCreateResult | null>> {
  const o = new Out();
  const rootDir = resolveProjectRoot(targetDirArg);

  if (!isGitRepo(rootDir)) {
    const msg = `Not a git repository: ${rootDir}`;
    if (options.json) {
      o.log(JSON.stringify({ success: false, error: msg }, null, 2));
    } else {
      o.err(pc.red(`\n✖ ${msg}`));
      o.log(pc.yellow('Git must be initialized to use worktree features.\n'));
    }
    o.failed = true;
    return o.done(null);
  }

  if (!checkTaskId(o, rootDir, taskId, options.json)) return o.done(null);

  const loc = resolveState(rootDir);
  const external = loc.mode === 'external';
  const worktreeDir = worktreeDirFor(loc, taskId);
  const branchName = `agent/task-${taskId}`;

  if (fs.existsSync(path.join(worktreeDir, '.git'))) {
    // A real worktree: make sure its mounts survived (they are the first thing a manual cleanup removes).
    const aiMounted = mountAi(external, worktreeDir, rootDir);
    linkWorktreeNodeModules(worktreeDir, rootDir);
    const msg = `Worktree already exists at: ${worktreeDir}`;
    if (options.json) {
      const info = {
        success: true, taskId, branch: branchName, worktreeDir, alreadyExists: true, aiMounted, message: msg,
      };
      o.log(JSON.stringify(info, null, 2));
    } else {
      o.log(pc.yellow(`\n⚠ ${msg}\n`));
    }
    return o.done({ success: true, taskId, branch: branchName, worktreeDir, aiMounted, message: msg });
  }

  if (fs.existsSync(worktreeDir)) {
    // Left behind by a manual or interrupted cleanup: git no longer knows it. An empty shell is safe
    // to clear; anything with files in it may be someone's work, so stop instead of deleting it.
    safeUnlinkWorktreeNodeModules(worktreeDir);
    safeUnlinkWorktreeAiDirectory(worktreeDir);
    if (fs.readdirSync(worktreeDir).length > 0) {
      const msg = `${worktreeDir} exists but is not a git worktree and still contains files. `
        + 'Move or delete it, then retry.';
      if (options.json) {
        o.log(JSON.stringify({ success: false, error: msg }, null, 2));
      } else {
        o.err(pc.red(`\n✖ ${msg}\n`));
      }
      o.failed = true;
      return o.done(null);
    }
    fs.rmdirSync(worktreeDir);
  }

  try {
    if (!options.json) {
      o.log(pc.cyan(`\n🌿 Spawning isolated Git Worktree for Task [${taskId}]...`));
    }

    fs.mkdirSync(loc.worktreesDir, { recursive: true });

    // Prune stale git worktrees so git worktree add does not fail on orphaned records
    try {
      execText('git', ['worktree', 'prune'], { cwd: rootDir, stdio: 'ignore' });
    } catch {}

    // The agent branch outlives a manually deleted worktree folder; reuse it (keeping its commits)
    // instead of failing on "a branch named ... already exists".
    let branchExists = true;
    try {
      execText(
        'git',
        ['rev-parse', '--verify', '--quiet', `refs/heads/${branchName}`],
        { cwd: rootDir, stdio: 'ignore' },
      );
    } catch {
      branchExists = false;
    }
    const add = branchExists
      ? `git worktree add "${worktreeDir}" "${branchName}"`
      : `git worktree add "${worktreeDir}" -b "${branchName}"`;
    runGit(o, add, rootDir, options.json);
    // A reused branch keeps the start commit it was first given.
    if (!branchExists) saveWorktreeStart(rootDir, branchName);
    if (branchExists && !options.json) {
      o.log(pc.dim(`  Reused existing branch ${branchName} (its earlier commits are kept).`));
    }

    // Link/mount .ai contract directory into the worktree
    const aiMounted = mountAi(external, worktreeDir, rootDir);
    linkWorktreeNodeModules(worktreeDir, rootDir);

    const result: WorktreeCreateResult = {
      success: true,
      taskId,
      branch: branchName,
      worktreeDir,
      aiMounted,
      message: `Worktree for ${taskId} created successfully`,
    };

    if (options.json) {
      o.log(JSON.stringify(result, null, 2));
    } else {
      o.log(pc.bold(pc.green(`\n✔ Worktree created successfully!`)));
      o.log(pc.dim('  Branch:     ') + pc.cyan(branchName));
      o.log(pc.dim('  Location:   ') + pc.white(worktreeDir));
      const mount = aiMounted ? pc.green('Linked to project root') : pc.dim('Resolved dynamically');
      o.log(pc.dim('  .ai Mount:  ') + mount);
      o.log(pc.dim('\nExecution Instructions:'));
      o.log(pc.white(`  Run your agent in: ${worktreeDir}`));
      o.log(pc.dim(`  When completed and verified, merge with: `) + pc.cyan(`nativ worktree merge ${taskId}\n`));
    }

    return o.done(result);
  } catch (err: any) {
    const msg = `Failed to create git worktree: ${err.message}`;
    if (options.json) {
      o.log(JSON.stringify({ success: false, error: msg }, null, 2));
    } else {
      o.err(pc.red(`\n✖ ${msg}\n`));
    }
    o.failed = true;
    return o.done(null);
  }
}

export interface WorktreeRemoveOptions {
  force?: boolean;
  json?: boolean;
}

export async function worktreeRemove(
  taskId: string,
  targetDirArg?: string,
  options: WorktreeRemoveOptions = {}
): Promise<WorktreeOutcome<WorktreeRemoveResult | null>> {
  const o = new Out();
  const rootDir = resolveProjectRoot(targetDirArg);

  if (!isGitRepo(rootDir)) {
    const msg = `Not a git repository: ${rootDir}`;
    if (options.json) {
      o.log(JSON.stringify({ success: false, error: msg }, null, 2));
    } else {
      o.err(pc.red(`\n✖ ${msg}\n`));
    }
    o.failed = true;
    return o.done(null);
  }

  const loc = resolveState(rootDir);
  const external = loc.mode === 'external';
  const worktreeDir = worktreeDirFor(loc, taskId);
  const branchName = `agent/task-${taskId}`;

  try {
    if (!options.json) {
      o.log(pc.yellow(`\n🗑 Cleaning up worktree for Task [${taskId}] without merging...`));
    }

    if (fs.existsSync(worktreeDir)) {
      safeUnlinkWorktreeNodeModules(worktreeDir);
      safeUnlinkWorktreeAiDirectory(worktreeDir);
      try {
        runGit(o, `git worktree remove "${worktreeDir}" --force`, rootDir, options.json);
      } catch {}
      try {
        execText('git', ['worktree', 'prune'], { cwd: rootDir, stdio: 'ignore' });
      } catch {}
      if (fs.existsSync(worktreeDir)) {
        try {
          fs.rmSync(worktreeDir, { recursive: true, force: true });
        } catch {}
      }
      if (!options.json) {
        o.log(pc.dim(`  ✔ Removed worktree directory: ${worktreeDir}`));
      }
    }

    // Delete branch
    try {
      execText('git', ['branch', '-D', branchName], { cwd: rootDir, stdio: 'ignore' });
      if (!options.json) {
        o.log(pc.dim(`  ✔ Discarded branch ${branchName}`));
      }
    } catch {
      // Ignore if branch doesn't exist
    }

    const result = {
      success: true,
      taskId,
      branch: branchName,
      removed: true,
      message: `Worktree for Task [${taskId}] removed`,
    };

    if (options.json) {
      o.log(JSON.stringify(result, null, 2));
    } else {
      o.log(pc.green(`\n✔ Worktree for Task [${taskId}] successfully removed.\n`));
    }
    return o.done(result);
  } catch (err: any) {
    const msg = `Failed to remove worktree: ${err.message}`;
    if (options.json) {
      o.log(JSON.stringify({ success: false, error: msg }, null, 2));
    } else {
      o.err(pc.red(`\n✖ ${msg}\n`));
    }
    o.failed = true;
    return o.done(null);
  }
}
