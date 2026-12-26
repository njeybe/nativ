import path from 'node:path';
import pc from 'picocolors';
import { parseIsolation, refuseHeadless } from '../../modules/gate/index.js';
import { resolveActiveProfileSettings } from '../../modules/settings/index.js';
import { loadPlan, resolveMainRoot, resolvePerson } from '../../modules/state/index.js';
import { addTaskUnlock, removeTaskUnlock } from '../../modules/guards/index.js';
import { queueOwnsLoop } from '../../runner/orchestrator.js';
import {
  blockTask, completeTask, startTask, editPlan, emitTaskEvent, recordOverride, startCheckout,
  renderStart, renderBlock, renderComplete, takeInboxLines,
} from '../../modules/app/index.js';
import { printLine, printRendered } from '../../tools/print-rendered.js';
import { getPlanPath, planCheckRefusal, TaskUnlockOptions, TaskCompleteOptions } from './task-common.js';

// Old import paths keep working; the helpers now live in the app module.
export { editPlan, emitTaskEvent, recordOverride, startCheckout };

export interface TaskStartOptions {
  /** Who claims the task; defaults to NATIV_AGENT_ID. */
  agent?: string;
  /** Human override: start a blocked task or one whose dependencies are unfinished. */
  force?: boolean;
  /** Person-only override: start even when the plan check rejects the task. */
  skipPlanCheck?: boolean;
}

function fail(message: string): void {
  console.error(pc.red(`
✖ ${message}
`));
  process.exitCode = 1;
}

export { printRendered };

export async function runTaskStart(taskId: string, targetDirArg?: string, options: TaskStartOptions = {}) {
  if (options.force && refuseHeadless('nativ task start --force')) return;
  if (options.skipPlanCheck && refuseHeadless('nativ task start --skip-plan-check')) return;
  const { targetDir } = getPlanPath(targetDirArg);
  const input = { taskId, root: targetDir, ...options };
  const out = await startTask(input, { planCheck: planCheckRefusal, queueOwnsLoop });
  printRendered(renderStart(out, taskId));
  if (out.ok) printInbox(targetDir, out.agent);
}

/** Print owner messages not yet seen; each prints once. */
export function printInbox(root: string, agent?: string): void {
  takeInboxLines(root, agent).forEach(printLine);
}

export async function runTaskUnlock(taskId: string, targetDirArg?: string, options: TaskUnlockOptions = {}) {
  if (!options.revoke && refuseHeadless('nativ task unlock')) return;
  const { targetDir, planPath } = getPlanPath(targetDirArg);
  const plan = loadPlan(planPath);
  if (!plan) {
    process.exitCode = 1;
    return;
  }
  if (!plan.milestones.some((m) => m.tasks.some((t) => t.id === taskId))) {
    console.error(pc.red(`\n✖ Task [${taskId}] not found in .ai/master_plan.json\n`));
    process.exitCode = 1;
    return;
  }

  if (options.revoke) {
    const removed = removeTaskUnlock(targetDir, taskId);
    console.log(removed ? pc.green(`\n✔ Task [${taskId}] re-locked to its target files.\n`) : pc.dim(`\nTask [${taskId}] was not unlocked.\n`));
    return;
  }
  addTaskUnlock(targetDir, taskId, options.reason?.trim() || undefined, resolvePerson(targetDir));
  console.log(pc.yellow(`\n⚠ Task [${pc.bold(taskId)}] unlocked: its agent may edit files outside targetFiles.`));
  console.log(pc.dim('  .ai/ contracts and secret files stay protected. Re-lock with `nativ task unlock ' + taskId + ' --revoke`.\n'));
}

export async function runTaskComplete(
  taskId: string,
  targetDirArg?: string,
  options: TaskCompleteOptions & { isolation?: string; result?: string } = {}
) {
  if (options.skipVerify && refuseHeadless('nativ task complete --no-verify')) return;
  let isolation: 'none' | 'clean' | undefined;
  try {
    isolation = parseIsolation(options);
  } catch (e) {
    return fail((e as Error).message);
  }
  const root = resolveMainRoot(path.resolve(targetDirArg || process.cwd()));
  const profile = resolveActiveProfileSettings(root);
  if (isolation === 'none' &&
    profile.verifyIsolationFailure === 'block' &&
    refuseHeadless('nativ task complete --isolation none')) return;
  const { targetDir } = getPlanPath(targetDirArg);
  const { notes, skipVerify, timeout, result } = options;
  const humanTerminal = Boolean(process.stdin.isTTY);
  const waitMs = options.noWait ? 0 : undefined;
  const out = await completeTask({
    taskId, root: targetDir, notes, result, skipVerify, timeout, isolation, humanTerminal, waitMs,
  });
  printRendered(renderComplete(out, taskId));
  if (out.ok) printInbox(targetDir);
}

export async function runTaskBlock(taskId: string, reason: string, targetDirArg?: string, problem?: string) {
  const { targetDir } = getPlanPath(targetDirArg);
  printRendered(renderBlock(await blockTask({ taskId, reason, root: targetDir, problem })));
}
