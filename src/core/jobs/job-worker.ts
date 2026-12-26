// Runs one queued check job: waits its turn, runs the command, records the result.
import fs from 'node:fs';
import { executeVerification } from '../verifier/executor.js';
import { openIsolation } from '../verifier/isolation.js';
import { homeBlockedMessage, resolveStateHome } from '../../modules/state/index.js';
import { acquireTurn, type TurnOptions } from './job-lock.js';
import { jobLogPath, readJob, updateJob, type JobRecord } from './job-store.js';

export interface JobWorkerDeps extends TurnOptions {
  heartbeatMs?: number;
  acquire?: (jobId: string, opts: TurnOptions) => Promise<() => void>;
}

const JOB_ID = /^j[0-9a-z]{4,40}$/;

export function assertJobId(id: string): void {
  if (!JOB_ID.test(id)) throw new Error(`Invalid job id: ${JSON.stringify(id)}`);
}

function appendLog(dir: string, id: string, text: string): void {
  if (text) fs.appendFileSync(jobLogPath(dir, id), text);
}

export async function runJob(jobId: string, deps: JobWorkerDeps): Promise<JobRecord> {
  assertJobId(jobId);
  const job = readJob(deps.jobsDir, jobId);
  if (!job) throw new Error(`Job ${jobId} does not exist.`);
  const beat = setInterval(
    () => updateJob(deps.jobsDir, jobId, { heartbeatAt: Date.now() }),
    deps.heartbeatMs ?? 15_000,
  );
  let release = () => {};
  try {
    try {
      release = await (deps.acquire ?? acquireTurn)(jobId, deps);
    } catch (err) {
      const blocked = homeBlockedMessage(err, deps.home ?? resolveStateHome());
      if (!blocked) throw err;
      // The check never ran, so the job is lost and the gate does not count it as an attempt.
      appendLog(deps.jobsDir, jobId, `${blocked}\n`);
      return updateJob(deps.jobsDir, jobId, { status: 'lost', finishedAt: Date.now() });
    }
    const now = Date.now();
    updateJob(deps.jobsDir, jobId, {
      status: 'running', pid: process.pid, startedAt: now, heartbeatAt: now,
    });
    const plan = await openIsolation(job.root, job.root, job.isolation ?? 'none');
    updateJob(deps.jobsDir, jobId, { ranIsolation: plan.mode, warnings: plan.warnings });
    const result = await executeVerification(
      job.command, plan.dir ?? job.root, job.timeoutMs, { env: plan.env },
    ).finally(() => plan.dispose?.());
    appendLog(deps.jobsDir, jobId, result.stdout + result.stderr);
    if (result.cause === 'timeout') appendLog(deps.jobsDir, jobId, '\n[timeout]\n');
    return updateJob(deps.jobsDir, jobId, {
      status: result.success ? 'passed' : 'failed',
      exitCode: result.exitCode,
      finishedAt: Date.now(),
    });
  } catch (err) {
    appendLog(deps.jobsDir, jobId, `\n[worker error] ${(err as Error).message}\n`);
    return updateJob(deps.jobsDir, jobId, { status: 'failed', exitCode: 1, finishedAt: Date.now() });
  } finally {
    clearInterval(beat);
    release();
  }
}
