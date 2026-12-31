import { spawnSync, type ChildProcess } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { resolveState, statePath, worktreeDirFor } from '../modules/state/index.js';
import Anthropic from '@anthropic-ai/sdk';
import { createPinnedAnthropicClient } from '../providers/claude-api.js';
import { loadMasterPlan } from '../core/verifier.js';
import { writeJsonAtomicSync } from '../core/lock-manager.js';
import { withArchivedAsDone } from '../core/milestone-archive.js';
import { AuthWatch } from './auth-pause.js';
import {
  cacheHitRate,
  computeActualCostUsd,
  emptyActualUsage,
  mergeActualUsage,
  recordRunnerUsage,
  type ActualTokenUsage,
} from '../core/telemetry.js';
import {
  resolveProjectRoot,
  linkWorktreeAiDirectory,
  safeUnlinkWorktreeAiDirectory,
  linkWorktreeNodeModules,
  safeUnlinkWorktreeNodeModules,
} from '../core/root-resolver.js';
import type { MasterPlanTask } from '../scanner/types.js';
import { ClaudeStreamReader, type StreamLineEvent } from './launchers/claude-cli.js';
import type { AgentLauncher, LaunchOutcome } from './launchers/types.js';
import {
  chooseLauncher,
  raiseAuthCard,
  startCommand,
  type LaunchDeps,
  type RunOutcome,
} from './supervisor-launch.js';
import { resolveRole, roleForTask } from '../core/model-routing.js';
import { resolveModelEfforts } from '../core/prices.js';
import { listModels } from '../providers/discovery.js';
import { secretsToRedact } from '../providers/redact-keys.js';
import { resolveApiKey } from '../providers/api-key.js';
import { saveWorktreeStart } from '../core/worktree-merge.js';

import {
  DEFAULT_IDLE_TIMEOUT_SECONDS,
  DEFAULT_KILL_GRACE_MS,
  DEFAULT_MAX_HISTORY,
  DEFAULT_MAX_LOG_BUFFER_BYTES,
  DEFAULT_NATIVE_ALLOWED_COMMANDS,
  DEFAULT_NATIVE_MAX_TURNS,
  DEFAULT_NATIVE_TOOL_TIMEOUT_MS,
  DEFAULT_RUNNER_COMMAND,
  DEFAULT_RUNNER_ENGINE,
  DEFAULT_TIMEOUT_SECONDS,
  NATIVE_MAX_OUTPUT_TOKENS,
  SupervisorError,
  isActiveStatus,
  type AbortResult,
  type ActiveRun,
  type AgentSupervisorOptions,
  type DispatchOptions,
  type ListRunsQuery,
  type LogSlice,
  type NativeRunState,
  type RunnerEngine,
  type RunnerRecord,
  type RunnerStatus,
  type RunnerThinking,
  type RunnerTokenUsageEvent,
} from './types.js';
import { isExecutableInPath, isPidAlive, killProcessTree, tailLines } from './process-utils.js';
import {
  buildDefaultClaudeCommand,
  buildRunnerEnv,
  buildRunnerPermissions,
  buildRunnerPrompt,
  runnerSettingsPath,
  formatClaudeStreamLine,
  parseRunnerAllowList,
  usesClaudeStreamJson,
  writeRunnerSettings,
  type ClaudeStreamResult,
} from './cli-config.js';
import { resolveToolShell } from './native-tools.js';
import {
  describeNativeError,
  nativeLimit,
  normalizeEngine,
  normalizeModel,
  normalizeThinkingBudget,
  resolveNativeThinking,
  supportsServerFallback,
} from './native-engine.js';
import { runNativeLoop, readRoleGuide } from './native-driver.js';
import { detectLimit, readCooldownMs, type LimitDetection } from './limit.js';
import {
  PauseBook,
  isQuickResumeFail,
  loadPausedRuns,
  resumeCommand,
  resumePrompt,
  writePauseStatus,
  withoutResume,
  type PauseDeps,
} from './pause-resume.js';
import {
  runTaskVerificationStep,
  mergeWorktreeStep,
  resetLogFile,
  type VerifyStepOutcome,
} from './run-lifecycle.js';
import {
  DEFAULT_MAX_TRANSCRIPTS,
  TranscriptWriter,
  type TranscriptPart,
  pruneTranscripts,
  streamLineParts,
  transcriptDir,
  transcriptFile,
  transcriptsEnabled,
} from './transcript.js';

// Re-export domain modules for full backward compatibility
export * from './types.js';
export * from './process-utils.js';
export * from './cli-config.js';
export * from './native-tools.js';
export * from './native-engine.js';
export * from './native-driver.js';
export * from './run-lifecycle.js';

/** How a dispatch continues a paused run: its command, prompt and the record it replaces. */
interface ResumePlan {
  prior: RunnerRecord;
  command?: string;
  prompt?: string;
}

/** `queueOwnsResume`: the queue resumes paused runs and sends the pause notice; no own timers. */
export type SupervisorOptions = AgentSupervisorOptions & { pause?: PauseDeps; queueOwnsResume?: boolean };

/**
 * Supervises autonomous agent runs: detached spawn inside an isolated git
 * worktree, a timeout killswitch, a bounded streaming log buffer, and
 * local-first persistence under `.nativ/runs/` (structure only, never secrets).
 *
 * Emits `runner_status` and `runner_log` events for SSE fan-out.
 */
/** Dispatch options the queue adds: its own run id and the branch to start from. */
export type QueueDispatchOptions = DispatchOptions & { runId?: string; baseRef?: string; prompt?: string };

// The key comes from nativ's resolver, never the SDK's own environment lookup.
export function defaultAnthropicClient(fetch?: typeof globalThis.fetch): Anthropic {
  const apiKey = resolveApiKey('claude-api');
  if (!apiKey) throw new Error('No Claude API key is saved');
  return createPinnedAnthropicClient(apiKey, fetch);
}

export class AgentSupervisor extends EventEmitter {
  private readonly rootDir: string;
  private readonly runsDir: string;
  private readonly defaultRunnerCommand: string;
  private readonly defaultTimeoutSeconds: number;
  private readonly maxLogBufferBytes: number;
  private readonly killGraceMs: number;
  private readonly idleTimeoutMs: number;
  private readonly maxHistory: number;
  private readonly defaultEngine: RunnerEngine;
  private readonly defaultNativeModel: string | null;
  private readonly modelEfforts: (model: string) => Promise<string[] | null>;
  private readonly nativeMaxTurns: number;
  private readonly nativeToolTimeoutMs: number;
  private readonly nativeAllowedCommands: ReadonlySet<string>;
  private readonly anthropicClientFactory: () => Anthropic;
  private readonly toolShell: string | boolean;
  private readonly transcriptsOption: boolean | undefined;
  private readonly active = new Map<string, ActiveRun>();
  private history: RunnerRecord[] = [];
  private closed = false;
  private readonly pauses: PauseBook;
  private readonly authWatch: AuthWatch;
  private readonly stepStops = new Set<string>();
  private readonly readers = new WeakMap<ActiveRun, ClaudeStreamReader>();
  private readonly lastResults = new Map<string, ClaudeStreamResult>();
  private readonly runOptions = new Map<string, DispatchOptions>();
  private readonly launchDeps: LaunchDeps;

  constructor(options: SupervisorOptions = {}) {
    super();
    this.rootDir = resolveProjectRoot(options.cwd);
    this.runsDir = statePath(resolveState(this.rootDir), 'runsDir');
    this.defaultRunnerCommand =
      options.defaultRunnerCommand ?? process.env.NATIV_RUNNER_COMMAND ?? DEFAULT_RUNNER_COMMAND;
    this.defaultTimeoutSeconds = options.defaultTimeoutSeconds ?? DEFAULT_TIMEOUT_SECONDS;
    this.maxLogBufferBytes = options.maxLogBufferBytes ?? DEFAULT_MAX_LOG_BUFFER_BYTES;
    this.killGraceMs = options.killGraceMs ?? DEFAULT_KILL_GRACE_MS;
    const idleSeconds = options.idleTimeoutSeconds ?? Number(process.env.NATIV_RUNNER_IDLE_TIMEOUT ?? DEFAULT_IDLE_TIMEOUT_SECONDS);
    this.idleTimeoutMs = Number.isFinite(idleSeconds) && idleSeconds > 0 ? idleSeconds * 1000 : 0;
    this.maxHistory = options.maxHistory ?? DEFAULT_MAX_HISTORY;
    this.defaultEngine = normalizeEngine(
      options.defaultEngine ?? process.env.NATIV_RUNNER_ENGINE,
      DEFAULT_RUNNER_ENGINE,
    );
    this.defaultNativeModel =
      normalizeModel(options.defaultNativeModel ?? process.env.NATIV_NATIVE_MODEL);
    this.modelEfforts = options.modelEfforts ?? ((model) => this.discoverEfforts(model));
    this.nativeMaxTurns = options.nativeMaxTurns ?? DEFAULT_NATIVE_MAX_TURNS;
    this.nativeToolTimeoutMs = options.nativeToolTimeoutMs ?? DEFAULT_NATIVE_TOOL_TIMEOUT_MS;
    this.nativeAllowedCommands = new Set(options.nativeAllowedCommands ?? DEFAULT_NATIVE_ALLOWED_COMMANDS);
    this.anthropicClientFactory = options.anthropicClientFactory ?? defaultAnthropicClient;
    this.toolShell = options.nativeShell ?? resolveToolShell();
    this.transcriptsOption = options.transcripts;
    this.launchDeps = options.launch ?? {};
    this.restoreHistory();
    this.pauses = new PauseBook(this.rootDir, { ...options.pause, manual: options.queueOwnsResume });
    this.authWatch = new AuthWatch(this.rootDir, {
      check: options.pause?.authCheck,
      setTimer: options.pause?.setTimer,
      resume: (id) => this.resumeLater(id),
    });
    for (const record of loadPausedRuns(this.runsDir)) {
      this.pauses.adopt(record, (id) => this.resumeLater(id));
    }
  }

  get projectRoot(): string {
    return this.rootDir;
  }

  // ─── Dispatch ───────────────────────────────────────────────────────────────

  private async discoverEfforts(model: string): Promise<string[] | null> {
    const list = await listModels(this.rootDir, 'claude-api');
    const found = list.models.find((entry) => entry.id === model);
    // Listed: its levels as they are (null takes none). Unlisted: the family rules decide.
    return found ? found.efforts : resolveModelEfforts(model, this.rootDir);
  }

  async dispatch(options: QueueDispatchOptions, resume?: ResumePlan): Promise<RunnerRecord> {
    if (this.closed) throw new SupervisorError('SHUTTING_DOWN', 'Supervisor is shutting down', 503);

    const taskId = (options.taskId || '').trim();
    if (!taskId) throw new SupervisorError('VALIDATION_ERROR', '"taskId" is required');
    if (this.active.has(taskId)) {
      throw new SupervisorError('TASK_ALREADY_RUNNING', `Task '${taskId}' already has a runner in flight`);
    }

    const task = this.requireTask(taskId);
    this.assertDependenciesMet(task);

    const engine = normalizeEngine(options.runnerEngine, this.defaultEngine);
    const thinkingBudget = normalizeThinkingBudget(options.thinkingBudget);
    const explicitModel = normalizeModel(options.model);
    const role = resolveRole(this.rootDir, roleForTask(task), task);

    // Read here, where a bad setting rejects the dispatch; a pause later only looks it up.
    this.pauses.setProbeStart(taskId, readCooldownMs(this.rootDir, role.provider));
    const routedModel = explicitModel ? null : role.model;
    const requestedModel = explicitModel ?? (routedModel && engine === 'cli' ? routedModel : null);
    const timeoutSeconds = this.normalizeTimeout(options.timeoutSeconds);
    const useWorktree = options.useWorktree !== false;
    const worktreeDir = useWorktree ? worktreeDirFor(resolveState(this.rootDir), taskId) : this.rootDir;

    const roleName = roleForTask(task);
    const runId = options.runId ?? randomUUID();
    let command: string;
    let native: NativeRunState | null = null;
    let thinking: RunnerThinking | null = null;
    let launcher: AgentLauncher | null = null;
    let provider: string | undefined;
    let effort: string | null = null;
    let lockedMessage: string | null = null;

    if (engine === 'native') {
      // The model writes POSIX shell; Windows' cmd.exe fallback would fail on nearly every command.
      if (process.platform === 'win32' && this.toolShell === true) {
        throw new SupervisorError(
          'BASH_NOT_FOUND',
          'The native engine runs the model\'s commands in bash, which was not found. Install Git for Windows (it ships Git Bash) or set NATIV_BASH_PATH to bash.exe.',
        );
      }
      const model = requestedModel ?? routedModel ?? this.defaultNativeModel;
      if (!model) {
        throw new SupervisorError(
          'VALIDATION_ERROR',
          'No model for this native run: set one on the worker role or pass "model", a model ID from your provider',
        );
      }
      const efforts = await this.modelEfforts(model);
      thinking = resolveNativeThinking(thinkingBudget, efforts, role.effort);
      native = {
        client: this.createAnthropicClient(),
        model,
        thinking,
        controller: new AbortController(),
        env: options.env,
      };
      command = `nativ native-engine --model ${model}`;
    } else {
      const rawCommand = (options.runnerCommand || '').trim() || this.defaultRunnerCommand;
      const custom = Boolean(resume?.command) || rawCommand !== 'claude';
      const selection = await chooseLauncher(
        { root: this.rootDir, role: roleName, customCommand: custom, runId, taskId },
        this.launchDeps,
      );
      if (!selection.ok && selection.code === 'NO_PROVIDER') {
        throw new SupervisorError('NO_PROVIDER', selection.message);
      }
      provider = selection.ok ? selection.launcher.id : role.provider;
      effort = role.effort;
      if (!selection.ok) {
        lockedMessage = selection.message;
        command = '(not started: model locked)';
      } else if (selection.launcher.id !== 'claude-cli') {
        launcher = selection.launcher;
        command = `${launcher.id} (launcher)`;
      } else if (custom) {
        command = (resume?.command ?? rawCommand)
          .replace(/\{taskId\}/g, taskId)
          .replace(/\{taskTitle\}/g, task.title)
          .replace(/\{worktreeDir\}/g, worktreeDir);
      } else {
        launcher = selection.launcher;
        command = this.prepareClaudeLaunch(task, worktreeDir, requestedModel, role.effort, options);
      }
      // 0 ("no extra thinking") leaves Claude Code on its own default rather than exporting MAX_THINKING_TOKENS=0.
      if (thinkingBudget !== null) thinking = { budget: thinkingBudget, effort: null, budgetTokens: thinkingBudget > 0 ? thinkingBudget : null };
    }

    // The effort lookup awaited: re-check, then take the pause with no await before active.set.
    if (this.closed) throw new SupervisorError('SHUTTING_DOWN', 'Supervisor is shutting down', 503);
    if (this.active.has(taskId)) {
      throw new SupervisorError('TASK_ALREADY_RUNNING', `Task '${taskId}' already has a runner in flight`);
    }
    // A manual dispatch replaces a pause; its timer must not fire later.
    this.pauses.take(taskId);

    const record: RunnerRecord = {
      runId,
      provider,
      taskId,
      status: useWorktree ? 'spawning_worktree' : 'running',
      engine,
      model: native?.model ?? requestedModel,
      thinking,
      usage: native ? emptyActualUsage(native.model) : null,
      pid: null,
      branch: useWorktree ? `agent/task-${taskId}` : null,
      worktreeDir,
      command,
      startedAt: new Date().toISOString(),
      endedAt: null,
      durationMs: null,
      exitCode: null,
      signal: null,
      timeoutSeconds,
      timedOut: false,
      logBytes: 0,
      logFile: path.join(this.runsDir, `${taskId}.log`),
      error: null,
      abortReason: null,
      verification: null,
      sessionId: resume?.prior.sessionId ?? null,
      resumeCount: resume ? (resume.prior.resumeCount ?? 0) + 1 : 0,
    };

    const run: ActiveRun = {
      record,
      task,
      child: null,
      timer: null,
      killTimer: null,
      buffer: '',
      aborting: false,
      settled: false,
      native,
      toolPid: null,
      lastActivity: Date.now(),
      idleTimer: null,
      streamJson: !native && usesClaudeStreamJson(command),
      lineBuffer: '',
      streamModel: null,
      transcript: null,
      launch: null,
    };
    this.readers.set(run, new ClaudeStreamReader((event) => this.handleStreamLine(run, event)));
    this.active.set(taskId, run);
    this.runOptions.set(taskId, options);
    // A resumed run appends to the paused run's log.
    if (!resume) this.resetLogFile(record);
    run.transcript = this.openTranscript(run);
    this.emitStatus(record);

    if (useWorktree) {
      try {
        this.provisionWorktree(record, options.baseRef);
      } catch (err: any) {
        this.finalize(run, 'failed', { error: `Worktree provisioning failed: ${err.message}` });
        throw new SupervisorError('WORKTREE_FAILED', `Worktree provisioning failed: ${err.message}`);
      }
      record.status = 'running';
      this.emitStatus(record);
    }

    try {
      if (native) this.startNativeRun(run, options, useWorktree);
      else if (lockedMessage) this.pauseLocked(run, lockedMessage);
      else this.spawnRunner(run, task, options, resume?.prompt ?? options.prompt, launcher, effort);
    } catch (err: any) {
      this.finalize(run, 'failed', { error: `Failed to spawn runner: ${err.message}` });
      throw new SupervisorError('SPAWN_FAILED', `Failed to spawn runner: ${err.message}`);
    }

    this.persist(record);
    return { ...record };
  }

  // ─── Pause and resume ───────────────────────────────────────────────────────

  /** Restarts a paused run: `--resume <session>` when there is one, else a fresh dispatch. */
  async resume(taskId: string): Promise<RunnerRecord> {
    const record = await this.resumeRun(taskId);
    writePauseStatus(this.active.get(taskId)?.transcript ?? null, 'resumed');
    return record;
  }

  private async resumeRun(taskId: string): Promise<RunnerRecord> {
    this.authWatch.release(taskId);
    const prior = this.pauses.take(taskId);
    if (!prior) throw new SupervisorError('TASK_NOT_PAUSED', `Task '${taskId}' is not paused`, 409);
    const options: DispatchOptions = {
      ...(this.runOptions.get(taskId) ?? {}),
      taskId,
      runnerEngine: prior.engine,
      useWorktree: prior.branch !== null,
    };
    if (prior.engine === 'native') return this.dispatch(options, { prior });
    if (prior.provider && prior.provider !== 'claude-cli') {
      return this.dispatch(options, { prior, prompt: resumePrompt(taskId) });
    }
    if (!prior.sessionId) return this.dispatch(options, { prior, command: withoutResume(prior.command) });
    const command = resumeCommand(prior.command, prior.sessionId);
    return this.dispatch(options, { prior, command, prompt: resumePrompt(taskId) });
  }

  /** Paused runs, oldest first. */
  listPaused(): RunnerRecord[] {
    return this.pauses.list().map((r) => ({ ...r }));
  }

  private resumeLater(taskId: string): void {
    this.resume(taskId).catch((err: any) => {
      this.emit('runner_resume_error', { taskId, error: err?.message ?? String(err) });
    });
  }

  /** Holds the run at a usage limit: worktree and log stay, the run is not finalized. */
  private pauseRun(run: ActiveRun, detection: LimitDetection, auth = false): void {
    const { record } = run;
    run.settled = true;
    this.clearTimers(run);
    this.interruptNative(run);
    this.lastResults.delete(record.runId);
    this.active.delete(record.taskId);
    this.appendLog(run, 'stderr', '\n[supervisor] usage limit reached; run paused\n');
    writePauseStatus(run.transcript, 'paused', auth ? 'owner_or_sign_in' : 'usage_limit');
    if (auth) this.pauses.holdForAuth(record);
    else this.pauses.pause(record, detection, (id) => this.resumeLater(id));
    this.history = [{ ...record }, ...this.history.filter((r) => r.runId !== record.runId)]
      .slice(0, this.maxHistory);
    this.persist(record);
    this.emitStatus(record);
  }

  /** A locked model never spawns: the card is raised, the run waits like a sign-in pause. */
  private pauseLocked(run: ActiveRun, message: string): void {
    this.appendLog(run, 'stderr', `\n[supervisor] ${message}\n`);
    this.pauseRun(run, { limited: true, resumeAt: null });
  }

  /** Writes the permissions file and returns the claude command the record shows. */
  private prepareClaudeLaunch(
    task: MasterPlanTask,
    worktreeDir: string,
    model: string | null,
    effort: string | null,
    options: DispatchOptions,
  ): string {
    if (!isExecutableInPath('claude')) {
      throw new SupervisorError(
        'CLAUDE_NOT_FOUND',
        "The 'claude' CLI executable was not found in PATH. Install Claude Code (npm install -g @anthropic-ai/claude-code), configure runnerCommand / NATIV_RUNNER_COMMAND, or dispatch with runnerEngine 'native'.",
      );
    }
    const extraAllowed = [...parseRunnerAllowList(process.env.NATIV_RUNNER_ALLOW), ...(options.allowedTools ?? [])];
    const permissions = buildRunnerPermissions(task, this.rootDir, extraAllowed, worktreeDir);
    const settingsFile = writeRunnerSettings(this.runsDir, task.id, permissions);
    return buildDefaultClaudeCommand(task, model, settingsFile, effort);
  }

  /** A resumed session that died at once: start over in the same worktree. */
  private async redispatchFresh(run: ActiveRun, options: DispatchOptions): Promise<void> {
    const { record } = run;
    this.appendLog(run, 'stderr', '\n[supervisor] resumed session failed at once; dispatching fresh\n');
    this.active.delete(record.taskId);
    try {
      await this.dispatch(options, { prior: record, command: withoutResume(record.command) });
      run.settled = true;
    } catch (err: any) {
      this.finalize(run, 'failed', { error: `Fresh dispatch after resume failed: ${err.message}` });
    }
  }

  /** Stops a live run after its step; the outcome holds it paused with its session. */
  stopAfterStep(taskId: string): void {
    const run = this.active.get(taskId);
    if (!run?.launch) return;
    this.stepStops.add(taskId);
    run.launch.stop({ afterStep: true });
  }

  // ─── Abort ──────────────────────────────────────────────────────────────────

  async abort(taskId: string, reason?: string): Promise<AbortResult> {
    const run = this.active.get(taskId);
    if (!run) throw new SupervisorError('TASK_NOT_RUNNING', `No active runner for task '${taskId}'`);

    run.aborting = true;
    run.record.abortReason = reason ?? 'Aborted by operator';
    this.clearTimers(run);
    this.interruptNative(run);

    const pid = run.record.pid;
    if (pid !== null) {
      killProcessTree(pid, 'SIGTERM');
      run.killTimer = setTimeout(() => {
        if (this.active.has(taskId) && isPidAlive(pid)) killProcessTree(pid, 'SIGKILL');
      }, this.killGraceMs);
      run.killTimer.unref?.();
    } else {
      this.finalize(run, 'aborted', { error: run.record.abortReason });
    }

    return {
      taskId,
      runId: run.record.runId,
      status: 'aborted',
      message: `Runner for task '${taskId}' terminated: ${run.record.abortReason}`,
    };
  }

  // ─── Queries ────────────────────────────────────────────────────────────────

  getRun(taskId: string): RunnerRecord | null {
    const run = this.active.get(taskId);
    if (run) return { ...run.record };
    const past = this.history.find((r) => r.taskId === taskId);
    return past ? { ...past } : null;
  }

  isRunning(taskId: string): boolean {
    return this.active.has(taskId);
  }

  listRuns(query: ListRunsQuery = {}): RunnerRecord[] {
    const live = [...this.active.values()].map((r) => ({ ...r.record }));
    const runs = query.activeOnly ? live : [...live, ...this.history.map((r) => ({ ...r }))];
    const filtered = query.taskId ? runs.filter((r) => r.taskId === query.taskId) : runs;
    return filtered.sort((a, b) => b.startedAt.localeCompare(a.startedAt));
  }

  /**
   * Returns the tail of a run's log. Live runs are served from the in-memory
   * ring buffer; finished runs fall back to `.nativ/runs/<taskId>.log`.
   */
  getLogs(taskId: string, tail = 200): LogSlice {
    const run = this.active.get(taskId);
    const record = run?.record ?? this.history.find((r) => r.taskId === taskId) ?? null;

    let text = run?.buffer ?? '';
    let truncated = run ? run.record.logBytes > Buffer.byteLength(text, 'utf8') : false;

    if (!run) {
      const file = record?.logFile ?? path.join(this.runsDir, `${taskId}.log`);
      try {
        text = fs.readFileSync(file, 'utf8');
      } catch {
        text = '';
      }
    }

    const sliced = tailLines(text, tail);
    if (sliced.length < text.length) truncated = true;

    return {
      taskId,
      runId: record?.runId ?? null,
      status: record?.status ?? null,
      totalBytes: record?.logBytes ?? Buffer.byteLength(text, 'utf8'),
      log: sliced,
      truncated,
    };
  }

  /** Kills every in-flight runner and releases timers. Safe to call twice. */
  shutdown(reason = 'Supervisor shutdown'): void {
    this.closed = true;
    this.pauses.clearAll();
    this.authWatch.clear();
    for (const [taskId, run] of [...this.active]) {
      this.clearTimers(run);
      this.interruptNative(run);
      if (run.record.pid !== null) killProcessTree(run.record.pid, 'SIGKILL');
      this.finalize(run, 'aborted', { error: reason });
      this.active.delete(taskId);
    }
    this.removeAllListeners();
  }

  // ─── Internals ──────────────────────────────────────────────────────────────

  private normalizeTimeout(value: number | undefined): number {
    if (value === undefined || value === null) return this.defaultTimeoutSeconds;
    if (!Number.isFinite(value) || value <= 0) {
      throw new SupervisorError('VALIDATION_ERROR', '"timeoutSeconds" must be a positive number');
    }
    return Math.floor(value);
  }

  private requireTask(taskId: string): MasterPlanTask {
    const { plan, error } = loadMasterPlan(this.rootDir);
    if (!plan) throw new SupervisorError('PLAN_NOT_FOUND', error ?? 'No .ai/master_plan.json found');
    for (const milestone of plan.milestones) {
      const task = milestone.tasks.find((t) => t.id === taskId);
      if (task) return task;
    }
    throw new SupervisorError('TASK_NOT_FOUND', `Task '${taskId}' is not declared in .ai/master_plan.json`);
  }

  private assertDependenciesMet(task: MasterPlanTask): void {
    if (!task.dependencies?.length) return;
    const { plan } = loadMasterPlan(this.rootDir);
    if (!plan) return;

    // Archived tasks are gone from live milestones; count them as completed.
    const byId = new Map<string, MasterPlanTask>();
    for (const milestone of withArchivedAsDone(plan).milestones) {
      for (const t of milestone.tasks) byId.set(t.id, t);
    }

    const unmet = task.dependencies.filter((id) => byId.get(id)?.status !== 'completed');
    if (unmet.length) {
      throw new SupervisorError(
        'UNMET_DEPENDENCIES',
        `Task '${task.id}' has unmet dependencies: ${unmet.join(', ')}`,
      );
    }
  }

  /** Creates the resolver's task worktree on `agent/task-<id>`, reusing an existing one. */
  private provisionWorktree(record: RunnerRecord, baseRef?: string): void {
    const worktreeDir = record.worktreeDir;
    const branch = record.branch!;

    // Prune stale git worktrees so git doesn't refuse creation
    try {
      spawnSync('git', ['worktree', 'prune'], { cwd: this.rootDir, stdio: 'ignore', windowsHide: true });
    } catch {}

    if (fs.existsSync(worktreeDir)) {
      const gitRef = path.join(worktreeDir, '.git');
      if (fs.existsSync(gitRef)) {
        linkWorktreeAiDirectory(worktreeDir, this.rootDir);
        linkWorktreeNodeModules(worktreeDir, this.rootDir);
        return;
      }
      // Zombie directory without .git: clean it up so git worktree add doesn't fail
      try {
        safeUnlinkWorktreeAiDirectory(worktreeDir);
        safeUnlinkWorktreeNodeModules(worktreeDir);
        fs.rmSync(worktreeDir, { recursive: true, force: true });
      } catch {}
    }

    fs.mkdirSync(path.dirname(worktreeDir), { recursive: true });

    // `-b` fails when the agent branch survived a previous run; reuse it instead.
    const addArgs = ['worktree', 'add', worktreeDir, '-b', branch, ...(baseRef ? [baseRef] : [])];
    let res = spawnSync('git', addArgs, {
      cwd: this.rootDir,
      encoding: 'utf8',
      windowsHide: true,
    });
    if (res.status === 0) {
      saveWorktreeStart(this.rootDir, branch);
    } else {
      res = spawnSync('git', ['worktree', 'add', worktreeDir, branch], {
        cwd: this.rootDir,
        encoding: 'utf8',
        windowsHide: true,
      });
    }
    if (res.status !== 0) {
      throw new Error(String(res.stderr || res.stdout || 'git worktree add failed').trim());
    }

    linkWorktreeAiDirectory(worktreeDir, this.rootDir);
    linkWorktreeNodeModules(worktreeDir, this.rootDir);
  }

  private spawnRunner(
    run: ActiveRun,
    task: MasterPlanTask,
    options: DispatchOptions,
    promptOverride: string | undefined,
    launcher: AgentLauncher | null,
    effort: string | null,
  ): void {
    const { record } = run;
    const prompt = promptOverride ?? buildRunnerPrompt(task, this.rootDir);
    run.transcript?.write('prompt', { text: prompt });
    const env = {
      ...(record.thinking?.budgetTokens ? { MAX_THINKING_TOKENS: String(record.thinking.budgetTokens) } : {}),
      NATIV_ROLE: options.env?.NATIV_ROLE?.trim() || 'worker',
      NATIV_RUN_ID: record.runId,
      NATIV_TASK_ID: record.taskId,
      NATIV_PROJECT_ROOT: this.rootDir,
      ...(record.worktreeDir !== this.rootDir ? { NATIV_WORKTREE: record.worktreeDir } : {}),
    };
    const settingsFile = launcher?.id === 'claude-cli' ? runnerSettingsPath(this.runsDir, record.taskId) : undefined;
    const settled = launcher
      ? this.startWithLauncher(run, launcher, { prompt, effort, env: { ...options.env, ...env }, settingsFile })
      : this.startWithCommand(run, prompt, { ...buildRunnerEnv(process.env, options.env), ...env });
    void settled.then((outcome) => this.handleOutcome(run, task, options, outcome));

    run.timer = setTimeout(() => this.handleTimeout(run), record.timeoutSeconds * 1000);
    run.timer.unref?.();
    this.startIdleWatchdog(run);
  }

  /** Terminates runs that go silent: a hung agent is caught long before the hard cap. */
  private startIdleWatchdog(run: ActiveRun): void {
    if (!this.idleTimeoutMs) return;
    run.lastActivity = Date.now();
    const every = Math.max(100, Math.min(this.idleTimeoutMs / 4, 15_000));
    run.idleTimer = setInterval(() => {
      if (Date.now() - run.lastActivity >= this.idleTimeoutMs) this.handleTimeout(run, 'idle');
    }, every);
    run.idleTimer.unref?.();
  }

  private handleTimeout(run: ActiveRun, kind: 'budget' | 'idle' = 'budget'): void {
    if (!this.active.has(run.record.taskId) || run.record.timedOut) return;
    if (run.idleTimer) clearInterval(run.idleTimer);
    run.idleTimer = null;
    run.record.timedOut = true;
    run.record.error =
      kind === 'idle'
        ? `Runner produced no output for ${Math.round(this.idleTimeoutMs / 1000)}s (inactivity watchdog)`
        : `Runner exceeded the ${run.record.timeoutSeconds}s timeout budget`;
    this.appendLog(run, 'stderr', `\n[supervisor] ${run.record.error} — terminating process tree\n`);
    this.interruptNative(run);

    const pid = run.record.pid;
    if (pid === null) {
      this.finalize(run, 'failed', {});
      return;
    }
    killProcessTree(pid, 'SIGTERM');
    run.killTimer = setTimeout(() => {
      if (isPidAlive(pid)) killProcessTree(pid, 'SIGKILL');
    }, this.killGraceMs);
    run.killTimer.unref?.();
  }

  private startWithCommand(run: ActiveRun, prompt: string, env: NodeJS.ProcessEnv): Promise<RunOutcome> {
    const { record } = run;
    const { done } = startCommand(record.command, {
      cwd: record.worktreeDir,
      env,
      prompt,
      onSpawn: (spawned) => {
        run.child = spawned;
        record.pid = spawned.pid ?? null;
      },
      onStdout: (chunk) => {
        if (run.streamJson) this.consumeStreamJson(run, chunk);
        else this.appendLog(run, 'stdout', chunk);
      },
      onStderr: (chunk) => this.appendLog(run, 'stderr', chunk),
      onError: (message) => {
        record.error = message;
        this.appendLog(run, 'stderr', `\n[supervisor] spawn error: ${message}\n`);
      },
      onFlush: () => this.readers.get(run)?.flush(),
      lastResult: () => this.lastResults.get(record.runId),
      outputTail: () => tailLines(run.buffer, 5),
    });
    return done;
  }

  private startWithLauncher(
    run: ActiveRun,
    launcher: AgentLauncher,
    input: { prompt: string; effort: string | null; env: Record<string, string>; settingsFile?: string },
  ): Promise<RunOutcome> {
    const { record } = run;
    const handle = launcher.start({
      cwd: record.worktreeDir,
      prompt: input.prompt,
      model: record.model,
      effort: input.effort,
      env: input.env,
      settingsFile: input.settingsFile,
      onPart: (parts) => this.handleLaunchParts(run, parts),
      onUsage: (result) => this.recordStreamUsage(run, result),
      onStep: () => {
        run.lastActivity = Date.now();
      },
    });
    run.launch = handle;
    return handle.wait();
  }

  private handleLaunchParts(run: ActiveRun, parts: TranscriptPart[]): void {
    run.lastActivity = Date.now();
    for (const [type, f] of parts) {
      if (type === 'assistant_text' || type === 'note') this.appendLog(run, 'stdout', `${f.text}\n`);
    }
    run.transcript?.writeParts(parts);
    this.emitStreamTools(run, parts);
  }

  /** Raises the sign-in card and holds the run: a sign-in problem is not a failed attempt. */
  private pauseForAuth(run: ActiveRun, outcome: LaunchOutcome): void {
    const { record } = run;
    raiseAuthCard(this.rootDir, {
      provider: record.provider ?? 'unknown',
      role: roleForTask(run.task),
      runId: record.runId,
      taskId: record.taskId,
      message: outcome.message,
    });
    this.appendLog(run, 'stderr', `\n[supervisor] ${outcome.message ?? 'sign-in needed'}\n`);
    this.pauseRun(run, { limited: true, resumeAt: null }, true);
    this.authWatch.hold(record.provider ?? 'unknown', record.taskId);
    const live = [...this.active.values()].map((r) => ({
      taskId: r.record.taskId, provider: r.record.provider, launch: r.launch,
    }));
    this.authWatch.stopSiblings(record.provider ?? 'unknown', live, record.taskId);
  }

  private relativeResume(retryAfterMs: number | null): number | null {
    return retryAfterMs === null ? null : this.pauses.now() + retryAfterMs;
  }

  /** Maps a launcher outcome onto the run outcomes: done, limit, auth, error, stopped. */
  private async handleOutcome(
    run: ActiveRun,
    task: MasterPlanTask,
    options: DispatchOptions,
    outcome: RunOutcome,
  ): Promise<void> {
    const { record } = run;
    const { code } = outcome;
    this.clearTimers(run);
    if (run.settled) return;
    record.exitCode = code;
    record.signal = outcome.signal ?? null;
    if (outcome.sessionId) record.sessionId = outcome.sessionId;

    if (run.aborting) {
      this.finalize(run, 'aborted', { error: record.abortReason });
      return;
    }
    if (record.timedOut) {
      this.finalize(run, 'failed', {});
      return;
    }
    this.lastResults.delete(record.runId);
    if (outcome.reason === 'limit') {
      const resumeAt = outcome.resumeAt ?? this.relativeResume(outcome.retryAfterMs);
      this.pauseRun(run, { limited: true, resumeAt });
      return;
    }
    if (outcome.reason === 'auth') {
      this.pauseForAuth(run, outcome);
      return;
    }
    if (outcome.reason === 'stopped' && this.authWatch.takeStopping(record.taskId)) {
      this.pauseForAuth(run, { ...outcome, message: 'Paused: the provider sign-in expired' });
      return;
    }
    if (outcome.reason === 'stopped' && this.stepStops.delete(record.taskId)) {
      this.pauseRun(run, { limited: true, resumeAt: null }, true);
      return;
    }
    if (outcome.reason === 'stopped') {
      this.finalize(run, 'aborted', { error: 'Runner stopped' });
      return;
    }
    const signal = outcome.signal ?? null;
    if (outcome.reason === 'error' && code !== 0 && isQuickResumeFail(record, Date.now())) {
      await this.redispatchFresh(run, options);
      return;
    }
    if (outcome.reason === 'error') {
      let errDetail = record.error ?? outcome.message ?? null;
      if (!errDetail) {
        const lastErrLine = run.buffer.trim().split('\n').filter(Boolean).pop()?.trim();
        const baseMsg = `Runner exited with code ${code ?? 'null'}${signal ? ` (${signal})` : ''}`;
        errDetail = lastErrLine && lastErrLine.length < 200 ? `${baseMsg}: ${lastErrLine}` : baseMsg;
      }
      this.finalize(run, 'failed', {
        error: errDetail,
      });
      return;
    }

    await this.completeSuccessfulRun(run, task, options);
  }

  /** Shared tail of a clean runner exit: optional verification, optional merge, then completion. */
  private async completeSuccessfulRun(run: ActiveRun, task: MasterPlanTask, options: DispatchOptions): Promise<void> {
    const { record } = run;
    if (options.verify) {
      const outcome = await this.runVerification(run, task);
      if (outcome !== 'pass') {
        this.finalize(run, 'failed', { error: record.verification?.error ?? 'Verification command failed' });
        return;
      }
    }

    if (options.autoMerge && record.branch) {
      record.status = 'merging';
      this.emitStatus(record);
      try {
        await this.mergeWorktree(run, task);
      } catch (err: any) {
        this.finalize(run, 'failed', { error: `Merge failed: ${err.message}` });
        return;
      }
    }

    this.finalize(run, 'completed', {});
  }

  // ─── Transcript ─────────────────────────────────────────────────────────────

  /** Opens the run's recording, or returns null: a recording problem must never stop a run. */
  private openTranscript(run: ActiveRun): TranscriptWriter | null {
    if (!(this.transcriptsOption ?? transcriptsEnabled(this.rootDir))) return null;
    const { record, task } = run;
    try {
      pruneTranscripts(transcriptDir(this.rootDir), DEFAULT_MAX_TRANSCRIPTS - 1);
      const secrets = secretsToRedact(this.rootDir);
      const writer = new TranscriptWriter(transcriptFile(this.rootDir, record.runId), { secrets });
      writer.write('run_start', {
        runId: record.runId,
        taskId: record.taskId,
        engine: record.engine,
        model: record.model,
        thinking: record.thinking,
        command: record.command,
        branch: record.branch,
        timeoutSeconds: record.timeoutSeconds,
        startedAt: record.startedAt,
        task: {
          title: task.title,
          assignedSubagent: task.assignedSubagent,
          complexity: task.complexity,
          targetFiles: task.targetFiles,
          verificationCommand: task.verificationCommand,
        },
      });
      return writer;
    } catch {
      return null;
    }
  }

  // ─── Claude Code stream-json (cli engine) ──────────────────────────────────

  private consumeStreamJson(run: ActiveRun, chunk: string): void {
    run.lastActivity = Date.now();
    const raw = this.readers.get(run)?.push(chunk, this.maxLogBufferBytes);
    // A runaway line without newlines must not grow without bound; show it raw instead.
    if (raw) this.appendLog(run, 'stdout', `${raw}
`);
  }

  private handleStreamLine(run: ActiveRun, { line: parsed, parts }: StreamLineEvent): void {
    if (parsed.model) run.streamModel = parsed.model;
    if (parsed.sessionId) run.record.sessionId = parsed.sessionId;
    if (parsed.result) this.lastResults.set(run.record.runId, parsed.result);
    if (parsed.text) this.appendLog(run, 'stdout', parsed.text);
    if (parsed.result) this.recordStreamUsage(run, parsed.result);
    run.transcript?.writeParts(parts);
    this.emitStreamTools(run, parts);
  }

  private emitStreamTools(run: ActiveRun, parts: TranscriptPart[]): void {
    const { runId, taskId, worktreeDir: cwd } = run.record;
    for (const [type, f] of parts) {
      if (type === 'tool_call') {
        this.emit('runner_tool', { runId, taskId, cwd, id: f.id, name: f.name, input: f.input });
      }
      if (type === 'tool_result') this.emit('runner_tool', { runId, taskId, id: f.id, ok: !f.isError });
    }
  }

  /** Claude Code reports the run's total cost and tokens once, in its final result event. */
  private recordStreamUsage(run: ActiveRun, result: ClaudeStreamResult): void {
    const { record } = run;
    const model = record.model ?? run.streamModel ?? 'unknown';
    const slice = {
      inputTokens: result.inputTokens,
      outputTokens: result.outputTokens,
      cacheCreationTokens: result.cacheCreationTokens,
      cacheReadTokens: result.cacheReadTokens,
    };
    const usage: ActualTokenUsage = {
      model,
      turns: result.turns || 1,
      ...slice,
      thinkingTokens: 0,
      costUsd: result.costUsd ?? computeActualCostUsd(model, slice),
    };
    record.usage = usage;
    const event: RunnerTokenUsageEvent = {
      runId: record.runId,
      taskId: record.taskId,
      model,
      turn: usage.turns,
      delta: usage,
      total: { ...usage, cacheHitRate: cacheHitRate(usage) },
      at: new Date().toISOString(),
    };
    this.emit('runner_token_usage', event);
    this.persist(record);
  }

  // ─── Native engine ──────────────────────────────────────────────────────────

  private createAnthropicClient(): Anthropic {
    try {
      return this.anthropicClientFactory();
    } catch (err: any) {
      throw new SupervisorError(
        'ANTHROPIC_CREDENTIALS_MISSING',
        `Could not initialise the Claude API client (${err?.message ?? err}). Set NATIV_ANTHROPIC_API_KEY.`,
      );
    }
  }

  /** Cancels the in-flight API stream and reaps the running bash tool command, if any. */
  private interruptNative(run: ActiveRun): void {
    // A launcher-run agent has no pid here; its handle stops it.
    run.launch?.stop();
    if (!run.native) return;
    run.native.controller.abort();
    if (run.toolPid !== null) {
      killProcessTree(run.toolPid, 'SIGKILL');
      run.toolPid = null;
    }
  }

  private startNativeRun(run: ActiveRun, options: DispatchOptions, useWorktree: boolean): void {
    const { record } = run;
    const native = run.native!;
    run.timer = setTimeout(() => this.handleTimeout(run), record.timeoutSeconds * 1000);
    run.timer.unref?.();
    this.startIdleWatchdog(run);

    const { effort, budgetTokens } = native.thinking;
    this.appendLog(
      run,
      'stdout',
      `[native] model=${native.model}` +
        (effort ? ` effort=${effort}` : '') +
        (budgetTokens ? ` budget_tokens=${budgetTokens}` : '') +
        ` fallbacks=${supportsServerFallback(native.model) ? 'default' : 'off'}\n`,
    );
    void this.driveNativeRun(run, options, useWorktree);
  }

  private async driveNativeRun(run: ActiveRun, options: DispatchOptions, useWorktree: boolean): Promise<void> {
    try {
      await runNativeLoop(
        {
          rootDir: this.rootDir,
          nativeMaxTurns: this.nativeMaxTurns,
          nativeToolTimeoutMs: this.nativeToolTimeoutMs,
          nativeAllowedCommands: this.nativeAllowedCommands,
          toolShell: this.toolShell,
          appendLog: (r, stream, chunk) => this.appendLog(r, stream, chunk),
          onToolRun: (record, name, input, ok) => {
            const { runId, taskId, worktreeDir: cwd } = record;
            this.emit('runner_tool', { runId, taskId, cwd, name, input, ok });
          },
          onTurnUsage: (record, delta, model) => {
            const event: RunnerTokenUsageEvent = {
              runId: record.runId,
              taskId: record.taskId,
              model,
              turn: record.usage!.turns,
              delta,
              total: { ...record.usage!, cacheHitRate: cacheHitRate(record.usage!) },
              at: new Date().toISOString(),
            };
            this.emit('runner_token_usage', event);
            this.persist(record);
          },
        },
        run,
        useWorktree,
      );
    } catch (err) {
      if (run.settled) return; // aborted or timed out: the stream rejection is expected
      const limit = nativeLimit(err, this.pauses.now());
      if (limit.limited) {
        this.pauseRun(run, limit);
        return;
      }
      const message = describeNativeError(err);
      this.appendLog(run, 'stderr', `\n[native] ${message}\n`);
      this.finalize(run, 'failed', { error: message });
      return;
    }
    if (run.settled) return;
    this.clearTimers(run);
    run.record.exitCode = 0;
    await this.completeSuccessfulRun(run, run.task, options);
  }

  private async runVerification(run: ActiveRun, task: MasterPlanTask): Promise<VerifyStepOutcome> {
    return runTaskVerificationStep(
      this.rootDir,
      run,
      task,
      (rec) => this.emitStatus(rec),
      (r, stream, chunk) => this.appendLog(r, stream, chunk),
    );
  }

  /** Quiet counterpart to `nativ worktree merge`: same safe merge, no stdout noise inside a server. */
  private mergeWorktree(run: ActiveRun, task: MasterPlanTask): Promise<void> {
    return mergeWorktreeStep(this.rootDir, run, task, (r, stream, chunk) => this.appendLog(r, stream, chunk));
  }

  // ─── Log buffer ─────────────────────────────────────────────────────────────

  private resetLogFile(record: RunnerRecord): void {
    resetLogFile(this.runsDir, record);
  }

  private appendLog(run: ActiveRun, stream: 'stdout' | 'stderr', chunk: string): void {
    if (!chunk) return;
    const { record } = run;
    run.lastActivity = Date.now();
    record.logBytes += Buffer.byteLength(chunk, 'utf8');

    run.buffer += chunk;
    if (Buffer.byteLength(run.buffer, 'utf8') > this.maxLogBufferBytes) {
      // Drop from the head, then realign to a line boundary so the oldest
      // retained entry is never a half-line.
      run.buffer = run.buffer.slice(run.buffer.length - this.maxLogBufferBytes);
      const nl = run.buffer.indexOf('\n');
      if (nl !== -1) run.buffer = run.buffer.slice(nl + 1);
    }

    try {
      fs.appendFileSync(record.logFile, chunk, 'utf8');
    } catch {
      // Best-effort persistence only.
    }

    this.emit('runner_log', {
      runId: record.runId,
      taskId: record.taskId,
      stream,
      chunk,
      at: new Date().toISOString(),
    });
  }

  // ─── State transitions & persistence ────────────────────────────────────────

  private clearTimers(run: ActiveRun): void {
    if (run.timer) clearTimeout(run.timer);
    if (run.killTimer) clearTimeout(run.killTimer);
    if (run.idleTimer) clearInterval(run.idleTimer);
    run.timer = null;
    run.killTimer = null;
    run.idleTimer = null;
  }

  private finalize(run: ActiveRun, status: RunnerStatus, patch: { error?: string | null }): void {
    // A process exit or aborted API stream can land after shutdown/abort already
    // settled the run; the first terminal status wins.
    if (run.settled) return;
    run.settled = true;
    const { record } = run;
    this.clearTimers(run);
    record.status = status;
    record.endedAt = new Date().toISOString();
    record.durationMs = Date.parse(record.endedAt) - Date.parse(record.startedAt);
    if (patch.error !== undefined) record.error = patch.error;
    record.pid = null;
    run.transcript?.write('run_end', {
      status,
      error: record.error,
      exitCode: record.exitCode,
      signal: record.signal,
      timedOut: record.timedOut,
      abortReason: record.abortReason,
      durationMs: record.durationMs,
      usage: record.usage,
      verification: record.verification,
    });

    this.active.delete(record.taskId);
    this.history = [{ ...record }, ...this.history.filter((r) => r.runId !== record.runId)].slice(0, this.maxHistory);
    this.persist(record);
    this.emitStatus(record);

    if (record.usage && record.usage.turns > 0) {
      // Spend is recorded whatever the outcome: failed and aborted runs are billed too.
      recordRunnerUsage(this.rootDir, run.task, record.usage).catch(() => {
        // Telemetry is advisory; the run record keeps the authoritative usage.
      });
    }
  }

  private emitStatus(record: RunnerRecord): void {
    this.emit('runner_status', { ...record, at: new Date().toISOString() });
  }

  private persist(record: RunnerRecord): void {
    try {
      writeJsonAtomicSync(path.join(this.runsDir, `${record.taskId}.json`), record);
    } catch {
      // Local-first persistence is advisory; in-memory state stays authoritative.
    }
  }

  /**
   * Rebuilds the recent-run list from `.nativ/runs/*.json` so a restarted
   * supervisor can still answer `/tasks/runs` and `/tasks/logs`. Records left
   * in an active phase by a crashed supervisor are reconciled to `failed`.
   */
  private restoreHistory(): void {
    let entries: string[];
    try {
      entries = fs.readdirSync(this.runsDir).filter((f) => f.endsWith('.json'));
    } catch {
      return;
    }

    const restored: RunnerRecord[] = [];
    for (const file of entries) {
      try {
        const record = JSON.parse(fs.readFileSync(path.join(this.runsDir, file), 'utf8')) as RunnerRecord;
        if (!record?.runId || !record?.taskId) continue;
        // Records persisted before dual-mode dispatch carry no engine fields.
        record.engine = record.engine ?? 'cli';
        record.model = record.model ?? null;
        record.thinking = record.thinking ?? null;
        record.usage = record.usage ?? null;
        if (isActiveStatus(record.status) && !(record.pid !== null && isPidAlive(record.pid))) {
          record.status = 'failed';
          record.error = 'host_exit: the supervisor restarted while the run was in flight';
          record.endedAt = record.endedAt ?? new Date().toISOString();
          record.pid = null;
        }
        restored.push(record);
      } catch {
        // Skip unreadable or corrupt run files.
      }
    }

    this.history = restored.sort((a, b) => b.startedAt.localeCompare(a.startedAt)).slice(0, this.maxHistory);
  }
}

export default AgentSupervisor;
