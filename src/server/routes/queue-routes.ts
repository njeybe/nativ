import { execText } from '../../modules/state/index.js';
import { clearStopFlag, readFreshStopFlag, setStopFlag } from '../../core/stop-flag.js';
import {
  acquireOrchestrator,
  queueOwnsLoop,
  readQueueState,
  releaseOrchestrator,
  requestStop,
} from '../../runner/orchestrator.js';
import { QueueRunner, setOwnerPause } from '../../runner/queue-runner.js';
import type { AgentSupervisor } from '../../runner/agent-supervisor.js';
import {
  defaultQueueDeps,
  loadQueueConfig,
  pauseMessage,
  queueStatus,
  stopMessage,
} from '../../commands/queue.js';
import { HttpError } from '../http-utils.js';
import { parseTaskId } from '../plan-utils.js';

const NOT_RUNNING = 'The queue is not running.';

/** Contract QueueStatus built from queue.json plus the live runs. */
export function queueView(root: string) {
  const live = queueStatus(root);
  const state = readQueueState(root);
  const runs = (live?.runs ?? []) as { runId: string; taskId: string; status: string }[];
  const branch = state?.milestoneId ? state.branches?.[state.milestoneId] ?? null : null;
  return {
    running: live !== null,
    state: state?.state ?? 'stopped',
    host: state?.host ?? null,
    startedAt: state?.startedAt ?? null,
    milestoneId: state?.milestoneId ?? null,
    branch,
    concurrency: state?.concurrency ?? 0,
    resumeAt: state?.resumeAt ?? null,
    holding: state?.holding ?? [],
    activeRuns: runs.filter((r) => r.status !== 'paused'),
    pausedRuns: runs
      .filter((r) => r.status === 'paused')
      .map((r) => ({ runId: r.runId, taskId: r.taskId, resumeAt: state?.resumeAt ?? null })),
  };
}

export function handleQueueStatus(root: string) {
  return { ok: true, queue: queueView(root) };
}

/** Throws 409 QUEUE_RUNNING while the queue owns the loop. */
export function assertQueueIdle(root: string): void {
  if (!queueOwnsLoop(root)) return;
  const host = readQueueState(root)?.host === 'studio' ? 'the Studio' : 'the command line';
  throw new HttpError(409, 'QUEUE_RUNNING', `The queue runner is working through the plan (from ${host}).`);
}

function currentBranch(root: string): string {
  try {
    return execText('git', ['rev-parse', '--abbrev-ref', 'HEAD'], {
      cwd: root, stdio: ['ignore', 'pipe', 'ignore'],
    }).trim() || 'main';
  } catch {
    return 'main';
  }
}

function parseConcurrency(value: unknown): number | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'number') throw new HttpError(400, 'VALIDATION_ERROR', '"concurrency" must be a number');
  return value;
}

/** Hosts the queue loop in the Studio process; the loop ends when it stops itself. */
export function handleQueueStart(root: string, supervisor: AgentSupervisor, body: Record<string, unknown>) {
  const concurrency = parseConcurrency(body.concurrency);
  let config;
  try {
    config = loadQueueConfig(root, { concurrency });
  } catch (err) {
    throw new HttpError(400, 'VALIDATION_ERROR', (err as Error).message);
  }
  const got = acquireOrchestrator(root, 'studio', {
    concurrency: config.concurrency, baseBranch: currentBranch(root),
  });
  if (!got.ok) throw new HttpError(409, 'QUEUE_RUNNING', got.reason);
  const runner = new QueueRunner(defaultQueueDeps(root, config, supervisor));
  runner.run().catch((err) => {
    console.error(`Queue failed: ${(err as Error).message}`);
    releaseOrchestrator(root);
  });
  return { ok: true, queue: queueView(root) };
}

export function handleQueueStop(root: string, body: Record<string, unknown>) {
  if (body.now !== undefined && typeof body.now !== 'boolean') {
    throw new HttpError(400, 'VALIDATION_ERROR', '"now" must be a boolean');
  }
  if (!queueOwnsLoop(root)) throw new HttpError(400, 'QUEUE_NOT_RUNNING', NOT_RUNNING);
  const now = body.now === true;
  const next = requestStop(root, { stopNow: now });
  return { ok: true, queue: queueView(root), message: stopMessage(next, now) };
}

export function handleQueuePause(root: string, body: Record<string, unknown>) {
  if (body.resume !== undefined && typeof body.resume !== 'boolean') {
    throw new HttpError(400, 'VALIDATION_ERROR', '"resume" must be a boolean');
  }
  if (body.afterStep !== undefined && typeof body.afterStep !== 'boolean') {
    throw new HttpError(400, 'VALIDATION_ERROR', '"afterStep" must be a boolean');
  }
  if (!queueOwnsLoop(root)) throw new HttpError(400, 'QUEUE_NOT_RUNNING', NOT_RUNNING);
  const resume = body.resume === true;
  setOwnerPause(root, !resume, body.afterStep === true);
  return { ok: true, queue: queueView(root), message: pauseMessage(resume) };
}

/** Asks a Studio-hosted queue to stop when the Studio closes. */
export function stopStudioQueue(root: string): void {
  const state = readQueueState(root);
  if (state?.host !== 'studio' || !queueOwnsLoop(root)) return;
  requestStop(root, { stopNow: true });
}

export function handleStop(root: string, body: Record<string, unknown>) {
  if (body.clear !== undefined && typeof body.clear !== 'boolean') {
    throw new HttpError(400, 'VALIDATION_ERROR', '"clear" must be a boolean');
  }
  if (body.clear === true) clearStopFlag(root);
  else setStopFlag(root, body.taskId === undefined ? undefined : parseTaskId(body.taskId));
  const flag = readFreshStopFlag(root);
  return { ok: true, active: flag !== null, taskId: flag?.taskId ?? null };
}
