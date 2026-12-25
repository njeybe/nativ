import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { CircuitBreaker } from '../../governor/circuit-breaker.js';
import { loadVerifySettings } from '../../modules/settings/index.js';
import { linkWorktreeDir, normalizeSlashes, resolveMainRoot } from '../../modules/state/index.js';
import { disposeTree } from '../verifier/clean-tree.js';
import { buildVerifyEnv } from '../verifier/verify-env.js';

export const REGRESSION_PREFIX = 'nativ-regress-';
const NO_START = 'no start commit to compare with';
const LIST_BUFFER = 64 * 1024 * 1024;

export interface StartCopyOptions {
  cwd: string;
  configDir: string;
  taskId: string;
  /** The check's files, copied from the current code into the old tree. */
  files: string[];
  seed?: number;
}

export interface StartCopy {
  dir: string;
  env: NodeJS.ProcessEnv;
}

export type StartCopyResult<T> =
  | { ok: true; value: T }
  | { ok: false; missing: boolean; reason: string };

function git(cwd: string, args: string[]): string {
  const stdio: ['ignore', 'pipe', 'ignore'] = ['ignore', 'pipe', 'ignore'];
  return execFileSync('git', args, { cwd, encoding: 'utf8', maxBuffer: LIST_BUFFER, stdio });
}

function startCommit(o: StartCopyOptions): string | null {
  const ref = CircuitBreaker.getBaseline(o.configDir, o.taskId);
  if (!ref) return null;
  try {
    git(o.cwd, ['cat-file', '-e', `${ref}^{commit}`]);
    return ref;
  } catch {
    return null;
  }
}

function filesOf(cwd: string, entry: string): string[] {
  const spec = normalizeSlashes(entry.trim()).replace(/^\.\//, '');
  const raw = git(cwd, ['ls-files', '-co', '--exclude-standard', '-z', '--', spec]);
  return raw.split('\0').filter(Boolean);
}

function copyFiles(cwd: string, dir: string, entries: string[]): void {
  for (const entry of entries) {
    for (const rel of filesOf(cwd, entry)) {
      const to = path.join(dir, rel);
      fs.mkdirSync(path.dirname(to), { recursive: true });
      fs.copyFileSync(path.join(cwd, rel), to);
    }
  }
}

function envFor(configDir: string, seed: number | undefined): NodeJS.ProcessEnv {
  const settings = loadVerifySettings(resolveMainRoot(configDir));
  const env = buildVerifyEnv(settings.verifyEnv);
  if (seed !== undefined) env.NATIV_TEST_SEED = String(seed);
  return env;
}

/**
 * Runs `fn` in a clean copy of the commit the task started from, with the check's files taken
 * from the current code. The copy is removed in every case.
 */
export async function withStartCopy<T>(
  o: StartCopyOptions, fn: (copy: StartCopy) => Promise<T>,
): Promise<StartCopyResult<T>> {
  const commit = startCommit(o);
  if (!commit) return { ok: false, missing: true, reason: NO_START };
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), REGRESSION_PREFIX));
  fs.rmdirSync(dir);
  const linked: string[] = [];
  try {
    git(o.cwd, ['-c', 'core.autocrlf=false', 'worktree', 'add', '--detach', dir, commit]);
    const settings = loadVerifySettings(resolveMainRoot(o.configDir));
    for (const name of settings.verifyLinks) {
      if (linkWorktreeDir(dir, o.cwd, name)) linked.push(name);
    }
    copyFiles(o.cwd, dir, o.files);
    const value = await fn({ dir, env: envFor(o.configDir, o.seed) });
    return { ok: true, value };
  } catch (err) {
    const reason = `could not prepare the start commit copy: ${(err as Error).message}`;
    return { ok: false, missing: false, reason };
  } finally {
    await disposeTree(o.cwd, dir, linked);
  }
}
