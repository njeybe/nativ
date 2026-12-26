import path from 'node:path';
import { canonicalPath } from '../modules/state/canonical-path.js';
import { resolveState } from '../modules/state/index.js';
/** Path normalising and target matching shared by the guards. */

export const CASE_INSENSITIVE = process.platform === 'win32' || process.platform === 'darwin';

export function normalizeSlashes(p: string): string {
  return p.replace(/\\/g, '/');
}

function comparable(p: string): string {
  const n = normalizeSlashes(p);
  return CASE_INSENSITIVE ? n.toLowerCase() : n;
}

function globToRegExp(glob: string): RegExp {
  let out = '';
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i];
    if (c === '*' && glob[i + 1] === '*') {
      const wholePart = i === 0 || glob[i - 1] === '/';
      // "**/" as a whole path part: zero or more whole folders, never part of a name.
      if (wholePart && glob[i + 2] === '/') {
        out += '(?:[^/]+/)*';
        i += 2;
        continue;
      }
      out += '.*';
      i++;
      if (glob[i + 1] === '/') i++;
    } else if (c === '*') {
      out += '[^/]*';
    } else if (c === '?') out += '[^/]';
    else out += c.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  }
  return new RegExp(`^${out}$`, CASE_INSENSITIVE ? 'i' : '');
}

/** A target entry matches an exact file, a directory prefix (`src/x` or `src/x/`), or a glob. */
export function matchesTarget(relPath: string, target: string): boolean {
  const entry = normalizeSlashes(target.trim()).replace(/^\.\//, '');
  if (!entry) return false;
  const file = comparable(relPath);
  if (/[*?]/.test(entry)) return globToRegExp(entry).test(relPath);
  const dir = comparable(entry.replace(/\/$/, ''));
  return file === dir || (entry.endsWith('/') && file.startsWith(`${dir}/`));
}

// Path inside a worktree folder of the resolver, relative to that worktree; else null.
function worktreeRelative(root: string, absolute: string): string | null {
  const rel = path.relative(canonicalPath(resolveState(root).worktreesDir), canonicalPath(absolute));
  if (rel === '' || rel.startsWith('..') || path.isAbsolute(rel)) return null;
  const parts = normalizeSlashes(rel).split('/');
  return parts.length > 1 ? parts.slice(1).join('/') : null;
}

/**
 * Path relative to the project root with forward slashes. A path inside a task worktree maps
 * to the same relative path in the main tree, so a worktree agent is judged by the same target files.
 * Returns null for paths outside the project.
 */
export function toProjectRelative(root: string, filePath: string, cwd: string): string | null {
  const absolute = path.resolve(cwd, filePath);
  const inWorktree = worktreeRelative(root, absolute);
  if (inWorktree) return inWorktree;
  let rel = path.relative(path.resolve(root), absolute);
  if (rel === '' || rel.startsWith('..') || path.isAbsolute(rel)) return null;
  rel = normalizeSlashes(rel);
  return rel;
}
