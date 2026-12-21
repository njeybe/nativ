import fs from 'node:fs';
import path from 'node:path';
import { MasterPlan, MasterPlanTask, MasterPlanMilestone } from '../../scanner/types.js';
import { applyEncodingCheck } from './encoding-check.js';
import { checkCodeShape, formatCodeShapeReport, modeForIssue } from '../code-shape.js';
import { contractDriftGate, formatDriftGate } from '../../modules/guards/index.js';
import { resolveActiveProfileSettings } from '../profiles.js';
import { resolveMainRoot } from '../root-resolver.js';
import { resolveState, statePath } from '../../modules/state/index.js';
import { resolveVerifyTimeout } from '../verify-timeout.js';
import { loadSettings } from '../../modules/settings/index.js';
import { runAcceptance } from '../acceptance/run.js';
import { recordAttempt } from '../acceptance/proof-store.js';
import { unmappedNote } from '../acceptance/text.js';
import {
  NO_ISOLATION, needsRun, openIsolation, runPhasesIn, runInPlan, diagnose,
} from './isolation.js';
import type { RunOptions } from './isolation.js';
import type { AcceptanceReport } from '../acceptance/run.js';
import type {
  AcceptanceRunOptions,
  BatchVerificationResult,
  TaskVerificationResult,
  VerificationResult,
} from './types.js';

export function loadMasterPlan(targetDir: string): { planPath: string; plan: MasterPlan | null; error?: string } {
  const planPath = statePath(resolveState(targetDir), 'plan');
  if (!fs.existsSync(planPath)) {
    return { planPath, plan: null, error: `No .ai/master_plan.json found at: ${planPath}` };
  }
  try {
    const raw = fs.readFileSync(planPath, 'utf8');
    const plan = JSON.parse(raw) as MasterPlan;
    return { planPath, plan };
  } catch (err: any) {
    return { planPath, plan: null, error: `Failed to parse .ai/master_plan.json: ${err.message}` };
  }
}

/**
 * Run the code-shape check on a task's target files and print a short summary to stderr.
 * In 'warn' mode (default) the result is untouched; in 'block' mode issues fail it with a reason.
 */
export function applyCodeShape(
  result: VerificationResult,
  targetDir: string,
  task: MasterPlanTask
): VerificationResult {
  if (result.skipped || !result.success) return result;
  const report = checkCodeShape(targetDir, task.targetFiles || []);
  if (report.issues.length === 0) return result;
  result.codeShape = report;
  const summary = formatCodeShapeReport(report);
  if (summary) console.error(summary);
  const blocking = report.issues.filter((i) => modeForIssue(report, i) === 'block');
  if (blocking.length > 0) {
    const names = [...new Set(blocking.filter((i) => i.category === 'config')
      .map((i) => i.message.split(' ')[0]))];
    const config = names.length > 0 ? `; unset-variable fallbacks: ${names.join(', ')}` : '';
    result.success = false;
    result.exitCode = 1;
    result.error = `Code shape check failed: ${blocking.length} issue(s) set to block${config}`;
  }
  return result;
}

/**
 * API and UI contract drift in the task's target files. Warn mode prints it; block mode fails
 * the check. Missing contract routes are left to the milestone check and `nativ contract diff`.
 */
export function applyContractDrift(
  result: VerificationResult,
  targetDir: string,
  task: MasterPlanTask
): VerificationResult {
  const scope = task.targetFiles || [];
  if (result.skipped || !result.success || scope.length === 0) return result;
  let gate;
  try {
    gate = contractDriftGate(targetDir, { scope });
  } catch (err: any) {
    console.error(`Contract drift check could not run: ${err?.message ?? err}`);
    return result;
  }
  if (!gate || (!gate.blocking.length && !gate.warnings.length)) return result;
  result.contractDrift = { blocking: gate.blocking, warnings: gate.warnings };
  for (const line of formatDriftGate(gate)) console.error(line);
  if (gate.blocking.length > 0) {
    result.success = false;
    result.exitCode = 1;
    result.error = `Contract drift check failed: ${gate.blocking.length} issue(s) set to block. `
      + 'Update the code, or propose a contract change with nativ task propose-patch.';
  }
  return result;
}

/**
 * The one verification every path shares: the configured phases in order, stopping at the
 * first failure, then the task's own command (both in a clean copy when isolation is on),
 * then the code-shape check on the real tree.
 */
export function verifyLimitMs(task: MasterPlanTask, options: RunOptions): number {
  const root = options.configDir ?? options.cwd;
  return resolveVerifyTimeout(root, task, options.timeout).ms;
}

/** A settings file that cannot be read fails the check with its reason. */
function settingsFailure(message: string): VerificationResult {
  const error = `${message.replace(/\.$/, '')}, so the check could not run. Fix it and verify again.`;
  const command = '.nativ/config.json'; // nativ-allow-state-literal: display text
  return { success: false, exitCode: 1, command, stdout: '', stderr: error, durationMs: 0, error };
}

type AcceptanceOptions = RunOptions & AcceptanceRunOptions;

const MAX_PROOF_CASES = 20;
const MAX_CASE_CHARS = 200;

function recordAcceptance(
  task: MasterPlanTask, options: AcceptanceOptions, report: AcceptanceReport,
): void {
  if (!options.acceptanceSource) return;
  const results = report.results.map(({ id, outcome, reason, cases }) => ({
    id, outcome, reason, fingerprint: report.fingerprints[id],
    cases: cases.slice(0, MAX_PROOF_CASES).map((name) => name.slice(0, MAX_CASE_CHARS)),
  }));
  const attempt = {
    at: new Date().toISOString(), source: options.acceptanceSource, mode: report.mode,
    results, checks: report.checks,
  };
  try {
    recordAttempt(options.configDir ?? options.cwd, task.id, attempt);
  } catch (err: any) {
    console.error(`Acceptance proof could not be recorded: ${err?.message ?? err}`);
  }
}

function acceptanceFailure(report: AcceptanceReport): string {
  const open = report.results.filter((r) => r.outcome !== 'passed' && r.outcome !== 'review');
  const names = open.map((r) => `${r.id} ${r.outcome}`).join(', ');
  const { required, verified } = report.counts;
  return `Acceptance check failed: ${verified} of ${required} required criteria verified (${names})`;
}

/**
 * Acceptance proof after the task's own check passed. Warn mode shows and records it; block mode
 * fails a task with a map when a required criterion is not passed. No map: only a note.
 */
export async function applyAcceptance(
  result: VerificationResult, options: AcceptanceOptions, task: MasterPlanTask,
): Promise<VerificationResult> {
  if (result.skipped || !result.success) return result;
  const configDir = options.configDir ?? options.cwd;
  if (loadSettings(configDir).acceptance.mode === 'off') return result;
  const criteria = task.acceptanceCriteria ?? [];
  if (!task.acceptanceMap) {
    if (criteria.length > 0) result.acceptanceNote = unmappedNote(criteria.length);
    return result;
  }
  const report = await runAcceptance(task, {
    cwd: options.cwd, configDir, timeout: options.timeout, isolation: result.isolation ?? 'none',
    seed: options.seed,
  });
  if (!report) return result;
  result.acceptance = report;
  recordAcceptance(task, options, report);
  if (report.mode === 'block' && report.counts.verified < report.counts.required) {
    result.success = false;
    result.exitCode = 1;
    result.error = acceptanceFailure(report);
  }
  return result;
}

/** What follows any run: diagnose a clean failure, then the code-shape, encoding and acceptance checks. */
export async function finishVerification(
  task: MasterPlanTask,
  options: AcceptanceOptions,
  ran: VerificationResult,
  failure: 'warn' | 'block',
): Promise<VerificationResult> {
  const result = ran.isolation === 'clean' && !ran.success
    ? await diagnose(task, options, ran, failure)
    : ran;
  const shaped = applyCodeShape(result, options.cwd, task);
  const checked = applyEncodingCheck(applyContractDrift(shaped, options.cwd, task), options.cwd, task);
  return applyAcceptance(await checked, options, task);
}

export async function runTaskVerification(
  task: MasterPlanTask,
  baseOptions: AcceptanceOptions,
): Promise<VerificationResult> {
  let limit: number;
  try {
    limit = verifyLimitMs(task, baseOptions);
  } catch (err: any) {
    return settingsFailure(err.message);
  }
  const options = { ...baseOptions, timeout: limit };
  const configDir = options.configDir ?? options.cwd;
  const settings = resolveActiveProfileSettings(resolveMainRoot(configDir));
  const wanted = options.isolation ?? settings.verifyIsolation;
  const owned = !options.plan;
  const plan = options.plan
    ?? (needsRun([task.verificationCommand], configDir, !!options.phases)
      ? await openIsolation(options.cwd, configDir, wanted)
      : NO_ISOLATION);
  try {
    const result = await runInPlan(task, options, plan);
    result.isolation = plan.mode;
    if (plan.warnings.length) result.warnings = [...plan.warnings];
    return await finishVerification(task, options, result, settings.verifyIsolationFailure);
  } finally {
    if (owned) await plan.dispose?.();
  }
}

/**
 * Run verification for a single specific task in the plan.
 */
export async function verifyTask(
  taskId: string,
  targetDirArg?: string,
  options: { timeout?: number; seed?: number } = {}
): Promise<TaskVerificationResult> {
  const targetDir = path.resolve(targetDirArg || process.cwd());
  const { plan, error } = loadMasterPlan(targetDir);

  if (!plan) {
    return {
      taskId,
      title: 'Unknown',
      milestoneId: 'unknown',
      milestoneName: 'Unknown',
      status: 'unknown',
      result: {
        success: false,
        exitCode: 1,
        command: '',
        stdout: '',
        stderr: error || 'Failed to load master plan',
        durationMs: 0,
        error: error || 'Failed to load master plan',
      },
    };
  }

  let foundTask: MasterPlanTask | null = null;
  let foundMilestone: MasterPlanMilestone | null = null;

  for (const m of plan.milestones) {
    const t = m.tasks.find((item) => item.id === taskId);
    if (t) {
      foundTask = t;
      foundMilestone = m;
      break;
    }
  }

  const archivedIn = plan.milestones.find((m) => m.archived?.taskIds.includes(taskId));
  if (!foundTask && archivedIn) {
    const error = archivedMessage(taskId, archivedIn.id);
    return {
      taskId, title: 'Archived', milestoneId: archivedIn.id, milestoneName: archivedIn.name,
      status: 'archived',
      result: { success: false, exitCode: 1, command: '', stdout: '', stderr: error, durationMs: 0, error },
    };
  }

  if (!foundTask || !foundMilestone) {
    return {
      taskId,
      title: 'Not Found',
      milestoneId: 'unknown',
      milestoneName: 'Unknown',
      status: 'unknown',
      result: {
        success: false,
        exitCode: 1,
        command: '',
        stdout: '',
        stderr: `Task [${taskId}] not found in .ai/master_plan.json`,
        durationMs: 0,
        error: `Task [${taskId}] not found`,
      },
    };
  }

  const runOpts = {
    cwd: targetDir, timeout: options.timeout, acceptanceSource: 'verify' as const, seed: options.seed,
  };
  const result = await runTaskVerification(foundTask, runOpts);
  return {
    taskId: foundTask.id,
    title: foundTask.title,
    milestoneId: foundMilestone.id,
    milestoneName: foundMilestone.name,
    status: foundTask.status,
    result,
  };
}

function archivedMessage(what: string, milestoneId: string): string {
  return `${what} is archived (milestone ${milestoneId}). `
    + `Run \`nativ milestone restore ${milestoneId}\` to bring its tasks back first.`;
}

function matchesMilestone(m: MasterPlanMilestone, wanted: string): boolean {
  return m.id === wanted || m.name.toLowerCase() === wanted.toLowerCase();
}

/**
 * Verify a batch of tasks (by milestone, all completed tasks, or the active in-progress task).
 */
export async function verifyBatch(
  targetDirArg?: string,
  options: {
    taskId?: string; milestoneId?: string; all?: boolean; timeout?: number; isolation?: 'none' | 'clean';
    seed?: number;
  } = {}
): Promise<BatchVerificationResult> {
  const targetDir = path.resolve(targetDirArg || process.cwd());
  const { plan, error } = loadMasterPlan(targetDir);

  if (!plan) {
    return {
      projectName: 'unknown',
      total: 0,
      passed: 0,
      failed: 1,
      skipped: 0,
      durationMs: 0,
      tasks: [
        {
          taskId: 'init',
          title: 'Plan Loader',
          milestoneId: 'unknown',
          milestoneName: 'Unknown',
          status: 'unknown',
          result: {
            success: false,
            exitCode: 1,
            command: '',
            stdout: '',
            stderr: error || 'Plan not found',
            durationMs: 0,
            error: error || 'Plan not found',
          },
        },
      ],
    };
  }

  // Filter tasks to run
  const candidates: { task: MasterPlanTask; milestone: MasterPlanMilestone }[] = [];

  const archivedWanted = options.milestoneId
    ? plan.milestones.find((m) => m.archived && matchesMilestone(m, options.milestoneId!))
    : undefined;
  if (archivedWanted) {
    return refusedBatch(plan.projectName, archivedWanted, archivedMessage(`Milestone ${archivedWanted.id}`, archivedWanted.id));
  }

  // verify --all leaves archived milestones out: their stubs hold no tasks.
  for (const m of plan.milestones) {
    for (const t of m.tasks) {
      if (options.taskId && t.id === options.taskId) {
        candidates.push({ task: t, milestone: m });
      } else if (options.milestoneId && matchesMilestone(m, options.milestoneId)) {
        candidates.push({ task: t, milestone: m });
      } else if (options.all) {
        // All tasks with verification commands (prefer completed or in_progress, but include all)
        candidates.push({ task: t, milestone: m });
      }
    }
  }

  // If no filters specified, find the current in_progress task, or next ready task
  if (!options.taskId && !options.milestoneId && !options.all) {
    let activeTask: { task: MasterPlanTask; milestone: MasterPlanMilestone } | null = null;
    for (const m of plan.milestones) {
      const inProgress = m.tasks.find((t) => t.status === 'in_progress');
      if (inProgress) {
        activeTask = { task: inProgress, milestone: m };
        break;
      }
    }
    if (!activeTask) {
      for (const m of plan.milestones) {
        const pending = m.tasks.find((t) => t.status === 'pending');
        if (pending) {
          activeTask = { task: pending, milestone: m };
          break;
        }
      }
    }
    if (activeTask) {
      candidates.push(activeTask);
    }
  }

  const results: TaskVerificationResult[] = [];
  let passed = 0;
  let failed = 0;
  let skipped = 0;
  let totalDuration = 0;

  // The phases check the whole project, so one run (and one clean tree) serves every task.
  const wanted = options.isolation
    ?? resolveActiveProfileSettings(resolveMainRoot(targetDir)).verifyIsolation;
  const runnable = candidates.filter((c) => c.task.status !== 'dropped');
  const commands = runnable.map((c) => c.task.verificationCommand);
  const isolation = runnable.length && needsRun(commands, targetDir, false)
    ? await openIsolation(targetDir, targetDir, wanted)
    : NO_ISOLATION;
  try {
    const phases = runnable.length
      ? await runPhasesIn(isolation.dir ?? targetDir, targetDir, options.timeout, isolation.env)
      : { reports: [] };
    totalDuration += phases.reports.reduce((sum, r) => sum + r.durationMs, 0);
    for (const { task, milestone } of candidates) {
      const runOpts = {
        cwd: targetDir, timeout: options.timeout, phases, plan: isolation, isolation: wanted,
        acceptanceSource: 'verify' as const, seed: options.seed,
      };
      const vResult = task.status === 'dropped'
        ? droppedResult(task)
        : await runTaskVerification(task, runOpts);
      totalDuration += vResult.durationMs;
      if (vResult.skipped) skipped++;
      else if (vResult.success) passed++;
      else failed++;
      results.push({
        taskId: task.id,
        title: task.title,
        milestoneId: milestone.id,
        milestoneName: milestone.name,
        status: task.status,
        result: vResult,
      });
    }
  } finally {
    await isolation.dispose?.();
  }

  return {
    projectName: plan.projectName,
    total: candidates.length,
    passed,
    failed,
    skipped,
    durationMs: totalDuration,
    tasks: results,
  };
}

/** A dropped task is never run: its notes may say its check is stale or too slow. */
function droppedResult(task: MasterPlanTask): VerificationResult & { skipReason: 'dropped' } {
  const command = task.verificationCommand;
  return {
    success: true, exitCode: 0, command, stdout: '', stderr: '', durationMs: 0,
    skipped: true, skipReason: 'dropped',
  };
}

function refusedBatch(projectName: string, m: MasterPlanMilestone, error: string): BatchVerificationResult {
  const result = { success: false, exitCode: 1, command: '', stdout: '', stderr: error, durationMs: 0, error };
  const task = { taskId: m.id, title: 'Archived milestone', milestoneId: m.id, milestoneName: m.name, status: 'archived', result };
  return { projectName, total: 1, passed: 0, failed: 1, skipped: 0, durationMs: 0, tasks: [task as TaskVerificationResult] };
}
