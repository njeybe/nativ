/** Target-file paths a task may store: inside the project, forward slashes, links followed. */
import fs from 'node:fs';
import path from 'node:path';

export type TargetPath = { ok: true; path: string } | { ok: false; message: string };

const BACKSLASH = String.fromCharCode(92);
const DRIVE_OR_UNC = /^[a-zA-Z]:|^\/\//;

const refuse = (message: string): TargetPath => ({ ok: false, message });
const outside = (target: string): TargetPath => refuse(`Target file "${target}" is outside the project`);

function isMissing(err: unknown): boolean {
  const code = (err as NodeJS.ErrnoException).code;
  return code === 'ENOENT' || code === 'ENOTDIR';
}

/** The path itself or its nearest ancestor that exists; a broken link counts as existing. */
function nearestEntry(abs: string): string {
  try {
    fs.lstatSync(abs);
    return abs;
  } catch (err) {
    if (!isMissing(err)) throw err;
    return nearestEntry(path.dirname(abs));
  }
}

const escapes = (rel: string): boolean => path.isAbsolute(rel) || rel === '..' || rel.startsWith(`..${path.sep}`);

/** The //server/share prefix of a UNC path, or '' for any other path. */
function uncShare(slashed: string): string {
  if (!slashed.startsWith('//')) return '';
  return slashed.split('/').slice(0, 4).join('/').toLowerCase();
}

function driveOf(slashed: string): string {
  const match = /^[a-zA-Z]:/.exec(slashed);
  return match ? match[0].toLowerCase() : '';
}

/** Refuses a UNC path or a path on another drive from its text alone, with no file system call. */
function leavesDrive(root: string, slashed: string): boolean {
  if (!DRIVE_OR_UNC.test(slashed)) return false;
  if (process.platform !== 'win32') return true;
  const rootSlashed = path.resolve(root).split(BACKSLASH).join('/');
  if (slashed.startsWith('//')) return uncShare(rootSlashed) !== uncShare(slashed);
  return driveOf(rootSlashed) !== driveOf(slashed);
}

/** Inside the project by name, either under the root as given or under its real path. */
function isInsideByName(root: string, realRoot: string, lexical: string): boolean {
  if (!escapes(path.relative(realRoot, lexical))) return true;
  return !escapes(path.relative(path.resolve(root), lexical));
}

function unreadableMessage(target: string, err: unknown): string {
  if (isMissing(err)) return `Target file "${target}" is a broken symbolic link, so its place cannot be checked`;
  return `Target file "${target}" cannot be read, so its place cannot be checked`;
}

/** Stores a target the way the plan keeps it, or refuses it and names the path. */
export function resolveTargetPath(root: string, target: string): TargetPath {
  const slashed = target.trim().split(BACKSLASH).join('/');
  if (!slashed) return refuse('A target file cannot be empty');
  if (leavesDrive(root, slashed)) return outside(target);
  const realRoot = fs.realpathSync(root);
  const lexical = path.isAbsolute(slashed) ? path.resolve(slashed) : path.resolve(realRoot, slashed);
  if (!isInsideByName(root, realRoot, lexical)) return outside(target);
  let entry: string;
  let realEntry: string;
  try {
    entry = nearestEntry(lexical);
    realEntry = fs.realpathSync(entry);
  } catch (err) {
    return refuse(unreadableMessage(target, err));
  }
  const rel = path.relative(realRoot, path.join(realEntry, path.relative(entry, lexical)));
  if (escapes(rel)) return outside(target);
  const stored = rel === '' ? '.' : rel.split(path.sep).join('/');
  return { ok: true, path: slashed.endsWith('/') ? `${stored}/` : stored };
}
