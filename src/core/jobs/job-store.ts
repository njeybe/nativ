// Records of background check jobs: one JSON file and one log per job.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { mutateJsonFileSync, withFileLockSync, writeJsonAtomicSync } from '../../modules/state/index.js';

export type JobStatus = 'queued' | 'running' | 'passed' | 'failed' | 'lost';

export interface JobRecord {
  v: 1;
  id: string;
  key: string;
  fingerprint: string;
  taskId: string | null;
  command: string;
  commit: string;
  root: string;
  status: JobStatus;
  pid: number | null;
  heartbeatAt: number | null;
  createdAt: number;
  startedAt: number | null;
  finishedAt: number | null;
  exitCode: number | null;
  timeoutMs: number;
  isolation?: 'none' | 'clean';
  ranIsolation?: 'none' | 'clean';
  warnings?: string[];
}

export type JobInput = Pick<JobRecord, 'command' | 'commit' | 'root' | 'fingerprint' | 'timeoutMs'>
  & Partial<Pick<JobRecord, 'taskId' | 'isolation'>>;

export const HEARTBEAT_STALE_MS = 60_000;
export const KEEP_FINISHED_JOBS = 50;
const FINISHED: JobStatus[] = ['passed', 'failed', 'lost'];

const sha256 = (text: string): string => crypto.createHash('sha256').update(text).digest('hex');

function git(root: string, args: string[]): string {
  return execFileSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
}

// Hash of the uncommitted change (limited to `paths` when given); 'clean' when there is none.
export function treeFingerprint(root: string, paths?: string[]): string {
  const scope = paths && paths.length > 0 ? ['--', ...paths] : [];
  const diff = git(root, ['diff', 'HEAD', ...scope]);
  const untracked = git(root, ['ls-files', '--others', '--exclude-standard', ...scope])
    .split('\n').filter(Boolean).sort();
  if (!diff && untracked.length === 0) return 'clean';
  const hash = crypto.createHash('sha256').update(diff);
  for (const rel of untracked) {
    const file = path.join(root, rel);
    // A folder link (.ai, node_modules) is hashed by its target text, never read as a file.
    const isLink = fs.lstatSync(file).isSymbolicLink();
    const content = isLink ? fs.readlinkSync(file) : fs.readFileSync(file);
    hash.update(`\0${rel}\0`).update(content);
  }
  return hash.digest('hex');
}

export function jobKey(
  root: string, commit: string, fingerprint: string, command: string, isolation = 'none',
): string {
  const parts = [path.resolve(root), commit, fingerprint, command, isolation];
  return sha256(parts.join('\0')).slice(0, 16);
}

// Short, lowercase and unique enough; only characters that are safe in file names everywhere.
function newJobId(): string {
  return `j${Date.now().toString(36)}${crypto.randomBytes(3).toString('hex')}`;
}

const jobFile = (dir: string, id: string): string => path.join(dir, `${id}.json`);

export function jobLogPath(dir: string, id: string): string {
  return path.join(dir, `${id}.log`);
}

export function readJob(dir: string, id: string): JobRecord | null {
  const file = jobFile(dir, id);
  if (!fs.existsSync(file)) return null;
  return JSON.parse(fs.readFileSync(file, 'utf8')) as JobRecord;
}

export function listJobs(dir: string): JobRecord[] {
  if (!fs.existsSync(dir)) return [];
  const ids = fs.readdirSync(dir).filter((f) => f.endsWith('.json')).map((f) => f.slice(0, -5));
  const jobs = ids.map((id) => readJob(dir, id)).filter((j): j is JobRecord => j !== null);
  return jobs.sort((a, b) => a.createdAt - b.createdAt);
}

export function createJob(dir: string, input: JobInput, now = Date.now()): JobRecord {
  const job: JobRecord = {
    v: 1,
    id: newJobId(),
    key: jobKey(input.root, input.commit, input.fingerprint, input.command, input.isolation),
    fingerprint: input.fingerprint,
    taskId: input.taskId ?? null,
    command: input.command,
    commit: input.commit,
    root: input.root,
    status: 'queued',
    pid: null,
    heartbeatAt: null,
    createdAt: now,
    startedAt: null,
    finishedAt: null,
    exitCode: null,
    timeoutMs: input.timeoutMs,
    isolation: input.isolation ?? 'none',
  };
  writeJsonAtomicSync(jobFile(dir, job.id), job);
  pruneJobs(dir);
  return job;
}

export function updateJob(dir: string, id: string, patch: Partial<JobRecord>): JobRecord {
  const file = jobFile(dir, id);
  if (!fs.existsSync(file)) throw new Error(`Job ${id} does not exist in ${dir}.`);
  mutateJsonFileSync<Record<string, unknown>>(file, (current) => {
    Object.assign(current, patch, { id });
  });
  return readJob(dir, id) as JobRecord;
}

// A queued or running job whose process is gone or silent is lost, never shown as running.
export function effectiveStatus(
  job: JobRecord,
  now: number,
  isAlive: (pid: number) => boolean,
): JobStatus {
  if (job.status !== 'running' && job.status !== 'queued') return job.status;
  if (job.pid !== null && !isAlive(job.pid)) return 'lost';
  const last = job.heartbeatAt ?? job.createdAt;
  return now - last > HEARTBEAT_STALE_MS ? 'lost' : job.status;
}

const VERIFIED_PREFIX = 'verified: ';

// The newest verified record of each task: a worktree merge needs it, so pruning spares it.
function newestVerifiedIds(finished: JobRecord[]): Set<string> {
  const newest = new Map<string, JobRecord>();
  for (const job of finished) {
    if (job.taskId === null || !job.command.startsWith(VERIFIED_PREFIX)) continue;
    const current = newest.get(job.taskId);
    if (!current || job.createdAt >= current.createdAt) newest.set(job.taskId, job);
  }
  return new Set([...newest.values()].map((j) => j.id));
}

// Keeps the newest finished jobs and each task's newest verified record; running and queued
// ones are never removed.
export function pruneJobs(dir: string, keep = KEEP_FINISHED_JOBS): void {
  const finished = listJobs(dir).filter((j) => FINISHED.includes(j.status));
  const spared = newestVerifiedIds(finished);
  const stale = finished.slice(0, Math.max(0, finished.length - keep));
  for (const job of stale.filter((j) => !spared.has(j.id))) {
    withFileLockSync(jobFile(dir, job.id), () => {
      fs.rmSync(jobFile(dir, job.id), { force: true });
      fs.rmSync(jobLogPath(dir, job.id), { force: true });
    });
  }
}
