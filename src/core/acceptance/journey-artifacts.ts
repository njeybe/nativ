import fs from 'node:fs';
import path from 'node:path';
import {
  MASK, loadEnvFiles, redactSecrets, resolveState, statePath,
} from '../../modules/state/index.js';
import type { JourneyLimits } from '../../modules/settings/index.js';

/** The only writer of the `proofArtifacts` folder: proof-artifacts/<task>/<attempt>/<check>/. */
export const MAX_ARTIFACT_FILES = 30;
const MIN_SECRET_LENGTH = 4;
const REDACTED = '[redacted]';
const SECRET_KEY = /PASSWORD|PASSWD|PASS|SECRET|TOKEN|KEY|PIN|CREDENTIAL|AUTH|PRIVATE/i;

export type ArtifactKind = 'screenshot' | 'recording' | 'requests' | 'console';

export interface ArtifactRecord {
  check: string;
  kind: ArtifactKind;
  file: string;
  bytes: number;
}

export interface CollectedArtifacts {
  artifacts: ArtifactRecord[];
  /** One line per file that was dropped or cut, for the attempt to show. */
  notes: string[];
}

function safeName(text: string): string {
  return text.replace(/[^\w.-]/g, '_');
}

/** Folder name of an attempt, from its timestamp. */
export function artifactKey(at: string): string {
  return safeName(at);
}

function kindOf(file: string): ArtifactKind | null {
  if (file.endsWith('.png')) return 'screenshot';
  if (file.endsWith('.webm')) return 'recording';
  if (file === 'requests.json') return 'requests';
  if (file === 'console.json') return 'console';
  return null;
}

function limitOf(kind: ArtifactKind, limits: JourneyLimits): number {
  if (kind === 'screenshot') return limits.screenshotBytes;
  if (kind === 'recording') return limits.recordingBytes;
  return limits.logBytes;
}

function isRedactable(key: string, value: string): boolean {
  if (value.length === 0) return false;
  if (SECRET_KEY.test(key)) return true;
  return value.length >= MIN_SECRET_LENGTH;
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// Secret-named keys are redacted at any length; other values under 4 characters
// (a port, DEBUG=1) are left alone because they would mangle a log.
// One pass, longest first, so a marker is never searched again.
function redactText(text: string, root: string): string {
  const values = Object.entries(loadEnvFiles(root))
    .filter(([key, value]) => isRedactable(key, value))
    .map(([, value]) => value)
    .sort((a, b) => b.length - a.length);
  let out = text;
  if (values.length > 0) {
    const pattern = new RegExp(values.map(escapeRegExp).join('|'), 'g');
    out = text.replace(pattern, REDACTED);
  }
  return redactSecrets(out).split(MASK).join(REDACTED);
}

function attemptDir(root: string, taskId: string): string {
  return path.join(statePath(resolveState(root), 'proofArtifacts'), safeName(taskId));
}

/** Copies the four kept kinds of file from `fromDir`, within the limits, and lists them. */
export function collectArtifacts(
  root: string,
  taskId: string,
  attempt: string,
  check: string,
  fromDir: string,
  limits: JourneyLimits,
): CollectedArtifacts {
  const result: CollectedArtifacts = { artifacts: [], notes: [] };
  const toDir = path.join(attemptDir(root, taskId), artifactKey(attempt), safeName(check));
  let total = 0;
  for (const file of fs.readdirSync(fromDir).sort()) {
    const kind = kindOf(file);
    const from = path.join(fromDir, file);
    if (!kind || !fs.statSync(from).isFile()) continue;
    if (result.artifacts.length >= MAX_ARTIFACT_FILES) {
      result.notes.push(`${file} dropped: more than ${MAX_ARTIFACT_FILES} files`);
      continue;
    }
    const limit = limitOf(kind, limits);
    let body: Buffer;
    if (kind === 'requests' || kind === 'console') {
      const text = redactText(fs.readFileSync(from, 'utf8'), root);
      body = Buffer.from(text, 'utf8');
      if (body.length > limit) {
        body = body.subarray(0, limit);
        result.notes.push(`${file} cut to ${limit} bytes`);
      }
    } else {
      if (fs.statSync(from).size > limit) {
        result.notes.push(`${file} dropped: over ${limit} bytes`);
        continue;
      }
      body = fs.readFileSync(from);
    }
    if (total + body.length > limits.totalBytes) {
      result.notes.push(`${file} dropped: over the total of ${limits.totalBytes} bytes`);
      continue;
    }
    fs.mkdirSync(toDir, { recursive: true });
    fs.writeFileSync(path.join(toDir, file), body);
    total += body.length;
    result.artifacts.push({ check, kind, file, bytes: body.length });
  }
  return result;
}

/** Removes the folders of attempts that are no longer in the proof file. */
export function pruneArtifacts(root: string, taskId: string, keepKeys: string[]): void {
  const dir = attemptDir(root, taskId);
  if (!fs.existsSync(dir)) return;
  const keep = new Set(keepKeys);
  for (const entry of fs.readdirSync(dir)) {
    if (keep.has(entry)) continue;
    fs.rmSync(path.join(dir, entry), { recursive: true, force: true });
  }
}
