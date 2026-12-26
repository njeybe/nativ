/** Target-file paths a task may store: inside the project, forward slashes, links followed. */
import fs from 'node:fs';
import path from 'node:path';

export type TargetPath = { ok: true; path: string } | { ok: false; message: string };

const BACKSLASH = String.fromCharCode(92);
const DRIVE_OR_UNC = /^[a-zA-Z]:|^\/\//;

const refuse = (message: string): TargetPath => ({ ok: false, message });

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

/** Stores a target the way the plan keeps it, or refuses it and names the path. */
export function resolveTargetPath(root: string, target: string): TargetPath {
  const slashed = target.trim().split(BACKSLASH).join('/');
  if (!slashed) return refuse('A target file cannot be empty');
  if (DRIVE_OR_UNC.test(slashed) && process.platform !== 'win32') {
    return refuse(`Target file "${target}" is outside the project`);
  }
  const realRoot = fs.realpathSync(root);
  const lexical = path.isAbsolute(slashed) ? path.resolve(slashed) : path.resolve(realRoot, slashed);
  const entry = nearestEntry(lexical);
  let realEntry: string;
  try {
    realEntry = fs.realpathSync(entry);
  } catch (err) {
    if (!isMissing(err)) throw err;
    return refuse(`Target file "${target}" is a broken symbolic link, so its place cannot be checked`);
  }
  const rel = path.relative(realRoot, path.join(realEntry, path.relative(entry, lexical)));
  if (escapes(rel)) return refuse(`Target file "${target}" is outside the project`);
  const stored = rel === '' ? '.' : rel.split(path.sep).join('/');
  return { ok: true, path: slashed.endsWith('/') ? `${stored}/` : stored };
}
