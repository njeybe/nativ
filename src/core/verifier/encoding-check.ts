import fs from 'node:fs';
import path from 'node:path';
import type { MasterPlanTask } from '../../scanner/types.js';
import { execText } from '../../modules/state/index.js';
import type { VerificationResult } from './types.js';

const BINARY_EXTENSIONS = new Set([
  '.png', '.jpg', '.jpeg', '.gif', '.webp', '.ico', '.bmp', '.pdf', '.zip', '.gz', '.tgz',
  '.woff', '.woff2', '.ttf', '.otf', '.eot', '.mp3', '.mp4', '.wav', '.webm', '.exe', '.dll',
  '.so', '.dylib', '.wasm', '.class', '.jar', '.bin', '.db', '.sqlite',
]);

/** True when the bytes are text (no NUL) that is not valid UTF-8; a BOM is fine. */
export function isInvalidUtf8(bytes: Buffer): boolean {
  if (bytes.includes(0)) return false;
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    return false;
  } catch {
    return true;
  }
}

/** Changed and untracked paths per git, relative to the root; empty outside a repository. */
export function changedPaths(root: string): string[] {
  let out: string;
  try {
    out = execText('git', ['status', '--porcelain', '-z', '--untracked-files=all'], {
      cwd: root, stdio: ['ignore', 'pipe', 'ignore'],
    });
  } catch {
    return [];
  }
  const entries = out.split('\0').filter(Boolean);
  const paths: string[] = [];
  for (let i = 0; i < entries.length; i++) {
    const code = entries[i].slice(0, 2);
    paths.push(entries[i].slice(3));
    // A rename carries its old path as the next entry.
    if (code.includes('R') || code.includes('C')) i++;
  }
  return paths;
}

/** Files among the given paths that are text but not valid UTF-8. */
export function findNonUtf8(root: string, files: string[]): string[] {
  const bad: string[] = [];
  for (const rel of files) {
    if (BINARY_EXTENSIONS.has(path.extname(rel).toLowerCase())) continue;
    const abs = path.join(root, rel);
    if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) continue;
    if (isInvalidUtf8(fs.readFileSync(abs))) bad.push(rel);
  }
  return bad;
}

function inTargets(rel: string, targets: string[]): boolean {
  const norm = rel.replace(/\\/g, '/');
  return targets.some((t) => {
    const target = t.replace(/\\/g, '/').replace(/\/$/, '');
    return norm === target || norm.startsWith(`${target}/`);
  });
}

/** Fail a passing result when a changed target file of the task is not valid UTF-8. */
export function applyEncodingCheck(
  result: VerificationResult,
  root: string,
  task: MasterPlanTask,
): VerificationResult {
  if (result.skipped || !result.success) return result;
  const targets = task.targetFiles || [];
  const changed = changedPaths(root).filter((p) => inTargets(p, targets));
  const bad = findNonUtf8(root, changed);
  if (bad.length === 0) return result;
  result.success = false;
  result.exitCode = 1;
  result.error = `These files are not valid UTF-8; save them as UTF-8: ${bad.join(', ')}`;
  return result;
}
