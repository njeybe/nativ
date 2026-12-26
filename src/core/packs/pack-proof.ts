import { createHash } from 'node:crypto';
import fs from 'node:fs';
import { executeVerification, openIsolation, suggestChecks } from '../../modules/gate/index.js';
import type { CheckPack } from './pack-schema.js';
import {
  execText, resolveGitHead, resolveState, statePath, writeJsonAtomicSync,
} from '../../modules/state/index.js';

export interface CheckProof {
  pack: string;
  check: string;
  commandHash: string;
  commit: string | null;
  pass: boolean;
  durationMs: number;
  at: string;
}

export interface TryResult {
  proof: CheckProof;
  warnings: string[];
}

export function hashCommand(command: string): string {
  return createHash('sha256').update(command).digest('hex');
}

function readProofs(file: string): CheckProof[] {
  if (!fs.existsSync(file)) return [];
  const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (!Array.isArray(raw)) throw new Error(`${file} must hold a JSON array of check proofs`);
  return raw;
}

/** Keeps one proof per pack and check; the newest replaces the older. */
export function recordProof(root: string, proof: CheckProof): void {
  const file = statePath(resolveState(root), 'checkProofs');
  const rest = readProofs(file).filter((p) => p.pack !== proof.pack || p.check !== proof.check);
  writeJsonAtomicSync(file, [...rest, proof]);
}

// Tracked files only: untracked ones never reach the isolated copy.
function hasUncommittedChanges(root: string): boolean {
  const out = execText('git', ['status', '--porcelain', '--untracked-files=no'], {
    cwd: root, encoding: 'utf8', windowsHide: true,
  });
  return out.trim().length > 0;
}

/** Runs one suggested check in a clean copy of the project and records the proof. */
export async function tryCheck(
  root: string,
  packs: CheckPack[],
  spec: string,
  files: string[] = [],
): Promise<TryResult> {
  const [packId, checkId] = spec.split(':');
  if (!packId || !checkId) throw new Error(`Check "${spec}" must look like <pack>:<check>`);
  const found = suggestChecks(root, packs, files).find((s) => s.pack === packId && s.check === checkId);
  if (!found) throw new Error(`No suggested check ${spec} for this project`);
  const dirty = hasUncommittedChanges(root);
  const plan = await openIsolation(root, root, 'clean');
  try {
    const timeoutMs = found.timeoutSeconds ? found.timeoutSeconds * 1000 : undefined;
    const res = await executeVerification(found.command, plan.dir ?? root, timeoutMs, { env: plan.env });
    const proof: CheckProof = {
      pack: packId,
      check: checkId,
      commandHash: hashCommand(found.command),
      commit: resolveGitHead(root),
      pass: res.success,
      durationMs: res.durationMs,
      at: new Date().toISOString(),
    };
    if (dirty) {
      return { proof, warnings: ['Proof skipped because of uncommitted changes: commit them first.'] };
    }
    if (plan.mode === 'clean') recordProof(root, proof);
    const warnings = plan.mode === 'clean' ? [] : [...plan.warnings, 'Not a clean copy: no proof recorded.'];
    return { proof, warnings };
  } finally {
    await plan.dispose?.();
  }
}
