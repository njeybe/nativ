// Lists the project's JS/TS source files for route extraction: git's view when possible, else a folder walk.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { normalizeSlashes } from '../../modules/state/index.js';

const EXTENSIONS = /\.(?:ts|tsx|js|jsx|mjs|cjs|mts|cts)$/i;
const SKIP_DIRS = new Set([
  'node_modules', 'dist', 'build', 'out', '.next', '.nuxt', '.svelte-kit', '.turbo', '.vercel', '.output',
  'coverage', '.git', 'vendor', '__tests__', '__mocks__', 'test', 'tests', 'e2e',
  'cypress', 'playwright', 'fixtures', 'stories', 'storybook-static',
]);
const SKIP_FILE = /(?:\.d\.ts|\.(?:test|spec|stories|e2e)\.[a-z]+|\.min\.js)$/i;
const MAX_FILES = 5000;
const MAX_BYTES = 512 * 1024;

export function isRouteSource(rel: string): boolean {
  const parts = normalizeSlashes(rel).split('/');
  if (parts.slice(0, -1).some((p) => SKIP_DIRS.has(p))) return false;
  const base = parts[parts.length - 1];
  return EXTENSIONS.test(base) && !SKIP_FILE.test(base);
}

function gitFiles(root: string): string[] | null {
  try {
    const out = execFileSync('git', ['ls-files', '-co', '--exclude-standard', '-z'], {
      cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 64 * 1024 * 1024,
    });
    return out.split('\0').filter(Boolean);
  } catch {
    return null;
  }
}

function walk(root: string, dir: string, out: string[], max: number): void {
  if (out.length >= max) return;
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(path.join(root, dir), { withFileTypes: true });
  } catch {
    return;
  }
  for (const e of entries) {
    const rel = dir ? `${dir}/${e.name}` : e.name;
    if (e.isDirectory()) {
      if (!SKIP_DIRS.has(e.name) && !e.name.startsWith('.')) walk(root, rel, out, max);
    } else if (e.isFile()) {
      out.push(rel);
    }
  }
}

/** Project-relative paths (forward slashes, no duplicates): git's list, else a folder walk stopped at `max`. */
export function listProjectFiles(root: string, max = Infinity): string[] {
  let files = gitFiles(root);
  if (!files) {
    files = [];
    walk(root, '', files, max);
  }
  return [...new Set(files.map(normalizeSlashes))];
}

/** Project-relative paths (forward slashes) of route source files, capped at 5000. */
export function listRouteSources(root: string): string[] {
  return listProjectFiles(root, MAX_FILES).filter(isRouteSource).slice(0, MAX_FILES);
}

export function readSource(root: string, rel: string): string | null {
  try {
    const file = path.join(root, rel);
    if (fs.statSync(file).size > MAX_BYTES) return null;
    return fs.readFileSync(file, 'utf8');
  } catch {
    return null;
  }
}
