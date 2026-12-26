import crypto from 'node:crypto';
import path from 'node:path';
import { execText } from './run-sync.js';

const CONFIG_KEY = 'nativ.projectId';
const MAX_SLUG = 24;

function git(root: string, args: string[]): string {
  return execText('git', args, { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] }).trim();
}

/** Safe display slug from a folder name: lowercase letters, digits and dashes, at most 24 characters. */
export function slugFromFolder(folder: string): string {
  const slug = folder.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  return slug.slice(0, MAX_SLUG).replace(/-+$/, '') || 'project';
}

export function newProjectId(folder: string): string {
  return `${slugFromFolder(folder)}-${crypto.randomBytes(4).toString('hex')}`;
}

/** The id stored in the repository's own git config, or null when none is set. */
export function readProjectId(root: string): string | null {
  try {
    return git(root, ['config', '--local', '--get', CONFIG_KEY]) || null;
  } catch {
    return null; // git exits 1 when the key is unset
  }
}

/** Returns the existing id, or makes one and stores it in .git/config. Needs a git repository. */
export function ensureProjectId(root: string): string {
  const existing = readProjectId(root);
  if (existing) return existing;
  const id = newProjectId(path.basename(path.resolve(root)));
  git(root, ['config', '--local', CONFIG_KEY, id]);
  return id;
}

/** Gives the folder a fresh id (the copy case), replacing the stored one. */
export function replaceProjectId(root: string): string {
  const id = newProjectId(path.basename(path.resolve(root)));
  git(root, ['config', '--local', CONFIG_KEY, id]);
  return id;
}

export function clearProjectId(root: string): void {
  if (readProjectId(root)) git(root, ['config', '--local', '--unset', CONFIG_KEY]);
}

/** The first commit of the repository, or null when there are no commits yet. */
export function readRootCommit(root: string): string | null {
  try {
    return git(root, ['rev-list', '--max-parents=0', 'HEAD']).split(/\r?\n/)[0] || null;
  } catch {
    return null;
  }
}
