import pc from 'picocolors';
import { AgentSupervisor } from './agent-supervisor.js';
import { queueOwnsLoop, readQueueState, requestStop, type QueueState } from './orchestrator.js';

export interface QueueStopOptions { now?: boolean; json?: boolean }
export interface QueueStatusOptions { json?: boolean }

/** What `nativ run stop` will do, for the CLI line and the MCP tool. */
export function stopMessage(state: QueueState, now: boolean): string {
  if (now) return 'Stop requested: the active runs are aborted and the queue exits.';
  return 'Stop requested: the queue exits once the active runs finish.';
}

export function pauseMessage(resume: boolean): string {
  if (resume) return 'Resumed: the queue dispatches again.';
  return 'Paused: nothing new is dispatched; active runs finish.';
}

export function notRunningLines(json?: boolean): string[] {
  if (json) return [JSON.stringify({ running: false })];
  return ['The queue is not running.'];
}

/** Asks the running queue to stop; returns the lines to show. */
export function queueStopLines(root: string, options: QueueStopOptions = {}): string[] {
  const state = readQueueState(root);
  if (!state || !queueOwnsLoop(root)) return notRunningLines(options.json);
  const next = requestStop(root, { stopNow: options.now === true });
  const message = stopMessage(next, options.now === true);
  if (options.json) return [JSON.stringify({ ok: true, stopNow: next.stopNow, message })];
  return [message];
}

/** The queue state plus active and paused runs, or null when the queue is not running. */
export function queueStatus(root: string): (QueueState & { running: true; runs: unknown[] }) | null {
  const state = readQueueState(root);
  if (!state || !queueOwnsLoop(root)) return null;
  const live = ['spawning_worktree', 'running', 'verifying', 'merging', 'paused'];
  const runs = new AgentSupervisor({ cwd: root }).listRuns()
    .filter((r) => live.includes(r.status))
    .map((r) => ({ taskId: r.taskId, runId: r.runId, status: r.status }));
  return { ...state, running: true, runs };
}

/** The status lines of `nativ run status`, plain text or JSON. */
export function queueStatusLines(root: string, options: QueueStatusOptions = {}): string[] {
  const status = queueStatus(root);
  if (!status) return notRunningLines(options.json);
  if (options.json) return [JSON.stringify(status, null, 2)];
  const lines = [`The queue is ${status.state} (${status.host}, pid ${status.pid}).`];
  if (status.milestoneId) lines.push(`Milestone: ${status.milestoneId}`);
  if (status.resumeAt) lines.push(`Paused until ${status.resumeAt}`);
  for (const r of status.runs as { taskId: string; status: string }[]) lines.push(`  ${r.taskId}: ${r.status}`);
  for (const h of status.holding ?? []) lines.push(pc.yellow(`  holding ${h.taskId}: ${h.why}`));
  if ((status as { pauseRequested?: boolean }).pauseRequested) lines.push('Paused by the owner.');
  if (status.stopRequested) lines.push('A stop was requested.');
  return lines;
}
