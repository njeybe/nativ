import fs from 'node:fs';
import path from 'node:path';
import {
  LEGACY_DIRS,
  checkProject,
  execText,
  readProjectId,
  resolveStateHome,
} from '../modules/state/index.js';

// Read lazily: this file and the state index import each other.
const dirs = () => LEGACY_DIRS;

/**
 * Resolves the primary project root containing the .ai/ contract specifications.
 * When running inside an isolated Git worktree (.worktrees/task-*), this safely
 * climbs back to the parent repository root so contracts, master plans, and
 * schemas remain accessible to sub-agents.
 */
export function resolveProjectRoot(startDirArg?: string): string {
  let current = path.resolve(startDirArg || process.cwd());

  // 1. Direct hit: .ai exists in the current directory
  if (fs.existsSync(path.join(current, dirs().state))) {
    return current;
  }

  // 2. Worktree directory convention (.worktrees/task-*)
  const worktreeIdx = current.indexOf(path.join(dirs().worktrees));
  if (worktreeIdx !== -1) {
    const candidate = current.substring(0, worktreeIdx).replace(/[\\/]$/, '');
    if (fs.existsSync(path.join(candidate, dirs().state))) {
      return candidate;
    }
  }

  // 3. Git worktree file inspection: in worktrees, .git is a file containing "gitdir: <path>"
  const gitPath = path.join(current, '.git');
  if (fs.existsSync(gitPath)) {
    try {
      const stat = fs.lstatSync(gitPath);
      if (stat.isFile()) {
        const content = fs.readFileSync(gitPath, 'utf8').trim();
        const match = content.match(/^gitdir:\s*(.+)$/i);
        if (match) {
          let gitDir = match[1].trim();
          if (!path.isAbsolute(gitDir)) {
            gitDir = path.resolve(current, gitDir);
          }
          // gitDir points to /path/to/repo/.git/worktrees/task-xxx
          // Main repo is 2 levels up from the worktrees metadata folder
          const mainRepo = path.resolve(gitDir, '..', '..');
          if (fs.existsSync(path.join(mainRepo, dirs().state))) {
            return mainRepo;
          }
        }
      }
    } catch {
      // Fall through to traversal
    }
  }

  // 4. Upward traversal fallback (climb until we find .ai or filesystem root)
  let prev = '';
  while (current && current !== prev) {
    if (fs.existsSync(path.join(current, dirs().state))) {
      return current;
    }
    prev = current;
    current = path.dirname(current);
  }

  return registeredGitRoot(startDirArg) ?? path.resolve(startDirArg || process.cwd());
}

/**
 * The main checkout, also from inside a task worktree. Worktrees link `.ai/` but not `.nativ/`,
 * so settings and keys must always come from here, never from the agent's own copy.
 */
export function resolveMainRoot(startDirArg?: string): string {
  const start = path.resolve(startDirArg || process.cwd());
  const marker = `${path.sep}${dirs().worktrees}${path.sep}`;
  const idx = `${start}${path.sep}`.indexOf(marker);
  if (idx !== -1 && fs.existsSync(path.join(start.slice(0, idx), dirs().state))) return start.slice(0, idx);
  const linked = linkedWorktreeMain(start);
  return linked ?? resolveProjectRoot(start);
}

/** The git main checkout when it carries an id registered for exactly that folder. */
function registeredGitRoot(startDirArg?: string): string | null {
  const root = resolveGitMainRoot(startDirArg);
  if (!root) return null;
  const id = readProjectId(root);
  if (!id) return null;
  return checkProject(resolveStateHome(), id, root).status === 'same' ? root : null;
}

const gitOut = (cwd: string, args: string[]): string[] =>
  execText('git', ['rev-parse', '--path-format=absolute', ...args], {
    cwd,
    stdio: ['ignore', 'pipe', 'ignore'],
  })
    .trim()
    .split('\n');

/** The common dir's parent when it is a `.git` folder; null for any other layout. */
const parentOfDotGit = (commonDir: string): string | null =>
  path.basename(commonDir) === '.git' ? path.dirname(path.resolve(commonDir)) : null;

// Main checkout: a linked worktree gives its main one, else the folder's own root. Null outside git.
export function resolveGitMainRoot(startDirArg?: string): string | null {
  const cwd = path.resolve(startDirArg || process.cwd());
  try {
    const flags = ['--git-common-dir', '--git-dir', '--show-toplevel'];
    const [commonDir, gitDir, top] = gitOut(cwd, flags);
    if (path.resolve(gitDir) === path.resolve(commonDir)) return path.resolve(top);
    return parentOfDotGit(commonDir);
  } catch {
    // --show-toplevel fails inside the git folder: use the common dir alone.
  }
  try {
    return parentOfDotGit(gitOut(cwd, ['--git-common-dir'])[0]);
  } catch {
    return null; // not a git repository, or git is missing
  }
}

const isInside = (parent: string, child: string): boolean => {
  const rel = path.relative(parent, child);
  return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel);
};

/**
 * For a git linked worktree, the main checkout from git's own `commondir` record. Only a checkout
 * that contains the worktree counts, so an edited `.git` file cannot point somewhere else.
 */
function linkedWorktreeMain(start: string): string | null {
  let top = start;
  while (!fs.existsSync(path.join(top, '.git'))) {
    const up = path.dirname(top);
    if (up === top) return null;
    top = up;
  }
  try {
    const gitFile = path.join(top, '.git');
    if (!fs.lstatSync(gitFile).isFile()) return null;
    const gitDirRaw = /^gitdir:\s*(.+)$/im.exec(fs.readFileSync(gitFile, 'utf8'))?.[1]?.trim();
    if (!gitDirRaw) return null;
    const gitDir = path.resolve(top, gitDirRaw);
    const common = fs.readFileSync(path.join(gitDir, 'commondir'), 'utf8').trim();
    const mainRepo = path.dirname(path.resolve(gitDir, common));
    return isInside(mainRepo, top) && fs.existsSync(path.join(mainRepo, dirs().state)) ? mainRepo : null;
  } catch {
    // No commondir (a submodule, or not a worktree): not a linked worktree.
    return null;
  }
}

/**
 * Creates a directory junction (Windows) or symlink (Unix) linking .ai/
 * from the main project root into the newly created worktree so path-relative
 * agent tools continue to work seamlessly.
 */
export function linkWorktreeAiDirectory(worktreeDir: string, rootDir: string): boolean {
  const rootAi = path.join(rootDir, dirs().state);
  const targetAi = path.join(worktreeDir, dirs().state);

  if (!fs.existsSync(rootAi) || fs.existsSync(targetAi)) {
    return false;
  }

  try {
    const isWindows = process.platform === 'win32';
    fs.symlinkSync(rootAi, targetAi, isWindows ? 'junction' : 'dir');
    return true;
  } catch {
    // If symlinks fail (restricted permissions), we can copy or rely on resolveProjectRoot
    return false;
  }
}

/**
 * Safely unlinks the .ai junction/symlink in a worktree directory before
 * Git or filesystem deletion touches it. On Windows, recursive deletion of an untracked
 * junction by tools like `git worktree remove --force` can traverse into the junction and
 * delete original files in the project root. This guarantees only the link itself is removed.
 */
export function safeUnlinkWorktreeAiDirectory(worktreeDir: string): boolean {
  const targetAi = path.join(worktreeDir, dirs().state);
  try {
    const stat = fs.lstatSync(targetAi);
    if (stat.isSymbolicLink() || (process.platform === 'win32' && stat.isDirectory())) {
      try {
        fs.unlinkSync(targetAi);
      } catch {
        fs.rmdirSync(targetAi);
      }
      return true;
    }
  } catch {
    // If it doesn't exist or isn't a link, ignore
  }
  return false;
}

/**
 * Creates a directory junction (Windows) or symlink (Unix) linking node_modules/
 * from the main project root into the newly created worktree so sub-agents have
 * access to project dependencies without running npm install in each worktree.
 */
export function linkWorktreeNodeModules(worktreeDir: string, rootDir: string): boolean {
  const rootModules = path.join(rootDir, 'node_modules');
  const targetModules = path.join(worktreeDir, 'node_modules');

  if (!fs.existsSync(rootModules) || fs.existsSync(targetModules)) {
    return false;
  }

  try {
    const isWindows = process.platform === 'win32';
    fs.symlinkSync(rootModules, targetModules, isWindows ? 'junction' : 'dir');
    return true;
  } catch {
    return false;
  }
}

/**
 * Safely unlinks the node_modules junction/symlink in a worktree directory before
 * Git or filesystem deletion touches it, ensuring original node_modules in the
 * project root are never deleted.
 */
export function safeUnlinkWorktreeNodeModules(worktreeDir: string): boolean {
  const targetModules = path.join(worktreeDir, 'node_modules');
  try {
    const stat = fs.lstatSync(targetModules);
    if (stat.isSymbolicLink() || (process.platform === 'win32' && stat.isDirectory())) {
      try {
        fs.unlinkSync(targetModules);
      } catch {
        fs.rmdirSync(targetModules);
      }
      return true;
    }
  } catch {
    // If it doesn't exist or isn't a link, ignore
  }
  return false;
}


/** Links a folder of the project root into a worktree (junction on Windows). */
export function linkWorktreeDir(worktreeDir: string, rootDir: string, name: string): boolean {
  const source = path.join(rootDir, name);
  const target = path.join(worktreeDir, name);
  if (!fs.existsSync(source) || fs.existsSync(target)) return false;
  try {
    fs.symlinkSync(source, target, process.platform === 'win32' ? 'junction' : 'dir');
    return true;
  } catch {
    return false;
  }
}

/** Removes only the link, never the folder it points to. */
export function safeUnlinkWorktreeDir(worktreeDir: string, name: string): boolean {
  const target = path.join(worktreeDir, name);
  try {
    if (!fs.lstatSync(target).isSymbolicLink()) return false;
    try {
      fs.unlinkSync(target);
    } catch {
      fs.rmdirSync(target);
    }
    return true;
  } catch {
    return false;
  }
}
