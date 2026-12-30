import { clearStopFlag, setStopFlag } from '../core/stop-flag.js';
import { matchesTarget } from '../core/enforcement.js';
import { pickDisjoint } from './parallel-picks.js';
import type { NotifyEvent } from '../core/notify.js';
import type { QueueData } from '../core/activity/event-types.js';
import { MAX_PROBE_WAIT_MS, probeWaitMs, type LimitDetection } from './limit.js';
import { LONG_PAUSE_MS, pauseNotice, resumePrompt } from './pause-resume.js';
import type { CheckOutcome } from './milestone-check.js';
import type { DocumenterOutcome, FinishOutcome } from './milestone-finish.js';
import { heartbeat, type QueueState } from './orchestrator.js';
import type { DispatchOptions, RunnerRecord } from './types.js';

export const TICK_MS = 5_000;
export const REVIEW_EVERY_MS = 60_000;
export const CLAIM_REFRESH_MS = 30 * 60_000;
export const STOPPED_TWICE_REASON = 'The worker stopped twice without finishing (queue)';

export interface QueueTask {
  id: string;
  title: string;
  status: string;
  dependencies: string[];
  targetFiles: string[];
  assignedSubagent: string;
  complexity?: string;
  pendingQuestion?: { id: string; question: string };
}

export interface QuestionHooks {
  /** Past answers of a task, for the restart prompt. */
  answers: (taskId: string) => { question: string; answer: string }[];
  /** Runs the PM on the question; 'escalated' leaves the task waiting. */
  pm: (task: QueueTask, pending: { id: string; question: string }) => Promise<'done' | 'escalated'>;
}

export interface QueueMilestone {
  id: string;
  name: string;
  tasks: QueueTask[];
}

export interface MilestoneBranchRef { branch: string; worktreeDir: string }

/** The supervisor calls the queue needs; tests pass a fake. */
export interface QueueSupervisor {
  dispatch(options: DispatchOptions & { runId?: string; baseRef?: string; prompt?: string }): Promise<RunnerRecord>;
  resume(taskId: string): Promise<RunnerRecord>;
  listPaused(): RunnerRecord[];
  getRun(taskId: string): RunnerRecord | null;
  abort(taskId: string, reason?: string): Promise<unknown>;
  /** Stops a live run after its current step and keeps its session for resume. */
  stopAfterStep?(taskId: string): void;
}

/** The queue state with the owner's after-step choice. */
type OwnerState = QueueState & { afterStep?: boolean };

export interface QueueDeps {
  supervisor: QueueSupervisor;
  /** The plan's active milestone, read fresh each tick; null when none is open. */
  milestone: () => QueueMilestone | null;
  store: { read(): QueueState; write(patch: Partial<QueueState>): QueueState; release(): void };
  now: () => number;
  newRunId: () => string;
  model: (task: QueueTask) => string | null;
  claim: (taskId: string, agentId: string) => Promise<void>;
  reclaim: (taskId: string) => Promise<void>;
  block: (taskId: string, reason: string) => Promise<void>;
  refreshClaim: (taskId: string) => Promise<void>;
  /** A clash sends the task back in the plan; `sentBack` tells the queue it is not an unmerged task. */
  merge: (taskId: string, intoDir: string) => Promise<{ merged: boolean; sentBack?: boolean }>;
  branchGone: (taskId: string) => boolean;
  ensureBranch: (state: QueueState, milestoneId: string) => MilestoneBranchRef;
  check: (m: QueueMilestone, ref: MilestoneBranchRef, fixRounds: number) => Promise<CheckOutcome>;
  documenter: (m: QueueMilestone) => Promise<DocumenterOutcome>;
  archive: (m: QueueMilestone, ref: MilestoneBranchRef, summary: string) => Promise<FinishOutcome>;
  reviews?: { pending(): boolean; run(): Promise<LimitDetection> };
  /** Question wait: absent means a pending question is not acted on. */
  questions?: QuestionHooks;
  /** One tool-less call; true when the limit is gone. */
  probe: () => Promise<boolean>;
  /** First probe wait in ms from settings; read when the deps are built. */
  probeStartMs?: number;
  notify: (event: NotifyEvent, key: string, summary: string) => void;
  event: (data: QueueData) => void;
  /** Sets or clears the stop flag that denies chat sessions' next tool. */
  stopFlag?: { set(): void; clear(): void };
  sleep?: (ms: number) => Promise<void>;
}

type Hold = { taskId: string; why: string };
const SETTLED = ['completed', 'dropped'];
const isDoc = (t: QueueTask) => t.assignedSubagent === 'documenter';
const iso = (ms: number) => new Date(ms).toISOString();

/** Two tasks clash when any target of one matches a target of the other, either way. */
export function sharesTarget(a: QueueTask, b: QueueTask): boolean {
  return a.targetFiles.some((x) => b.targetFiles.some((y) => matchesTarget(x, y) || matchesTarget(y, x)));
}

/** Ready tasks that share no file with running work or with each other. */
export function pickAvailable(ready: QueueTask[], busy: QueueTask[]): QueueTask[] {
  return pickDisjoint(ready, busy, ready.length, sharesTarget);
}

/** Sets or clears the owner pause on a running queue; the runner acts on its next tick. */
export function setOwnerPause(root: string, on: boolean, afterStep = false): QueueState {
  const patch: Partial<OwnerState> = { pauseRequested: on, afterStep: on && afterStep };
  return heartbeat(root, patch);
}

/** The stop flag in a project root, for the queue deps. */
export function rootStopFlag(root: string): { set(): void; clear(): void } {
  return { set: () => void setStopFlag(root, undefined, new Date(), true), clear: () => void clearStopFlag(root) };
}

function requireMilestoneId(state: QueueState): string {
  if (!state.milestoneId) throw new Error('Queue state has no milestoneId for this run');
  return state.milestoneId;
}

/** Drains the plan: dispatch, merge, check, documenter, archive, next milestone. */
export class QueueRunner {
  private readonly active = new Map<string, QueueTask>();
  private readonly checked = new Map<string, string>();
  private readonly docsDone = new Set<string>();
  private readonly checkHeld = new Set<string>();
  private lastReviewAt = -Infinity;
  private lastRefreshAt = -Infinity;
  private probing = false;
  private pauseNoticed = false;
  private holdKey = '';
  // The agent id each active task was claimed under; a resumed run reuses it.
  private readonly agents = new Map<string, string>();
  private ticking = false;
  // Runs asked to stop after their step, then those held until the owner resumes.
  private readonly stepStopping = new Set<string>();
  private readonly ownerHeld = new Set<string>();
  // Tasks parked on a question; the flag says the PM run already started.
  private readonly waiting = new Map<string, boolean>();

  constructor(private readonly deps: QueueDeps) {}

  /** Ticks until the queue exits. */
  async run(): Promise<void> {
    const sleep = this.deps.sleep ?? ((ms) => new Promise<void>((r) => setTimeout(r, ms)));
    while (await this.tick()) await sleep(TICK_MS);
  }

  /** One pass of the loop; false once the queue has released. Ticks never overlap. */
  async tick(): Promise<boolean> {
    if (this.ticking) return true;
    this.ticking = true;
    try {
      return await this.step();
    } finally {
      this.ticking = false;
    }
  }

  private save(patch: Partial<QueueState>): QueueState {
    return this.deps.store.write(patch);
  }

  private async step(): Promise<boolean> {
    let state = this.save({});
    await this.settleRuns(state);
    state = this.deps.store.read();
    if (state.stopRequested) return this.stopping(state);
    if (state.state === 'paused_limit') return this.whilePaused(state);
    if (await this.ownerPaused(state)) return true;
    if (await this.reviewLimited()) return true;
    const m = this.deps.milestone();
    if (!m) return this.finish();
    const ref = this.deps.ensureBranch(state, m.id);
    state = this.save({ milestoneId: m.id, branches: state.branches });
    if (this.readyToFinish(m, state)) return this.finishMilestone(m, ref, state);
    await this.questionStep(m, state);
    await this.fill(m, ref, state);
    if (!this.active.size && !this.waiting.size) this.hold(m, this.deps.store.read());
    return true;
  }

  /** Starts the PM once per waiting task; after the answer, resumes or restarts the worker. */
  private async questionStep(m: QueueMilestone, state: QueueState): Promise<void> {
    const hooks = this.deps.questions;
    if (!hooks) return;
    for (const [id, started] of [...this.waiting]) {
      const task = m.tasks.find((t) => t.id === id);
      if (!task) {
        this.waiting.delete(id);
        continue;
      }
      if (task.pendingQuestion) {
        if (!started) this.startPm(hooks, task, task.pendingQuestion);
        continue;
      }
      this.waiting.delete(id);
      await this.afterAnswer(task, state, hooks);
    }
  }

  private startPm(hooks: QuestionHooks, task: QueueTask, pending: { id: string; question: string }): void {
    this.waiting.set(task.id, true);
    hooks.pm(task, pending).catch((err: any) => {
      this.deps.notify('queue_holding', `${task.id}:pm`, `The PM run for ${task.id} failed: ${err?.message ?? err}`);
    });
  }

  /** The same worker continues; where it cannot resume, it restarts with the answers. */
  private async afterAnswer(task: QueueTask, state: QueueState, hooks: QuestionHooks): Promise<void> {
    try {
      await this.deps.supervisor.resume(task.id);
      this.active.set(task.id, task);
      return;
    } catch (err: any) {
      if (err?.code !== 'TASK_NOT_PAUSED') throw err;
    }
    const answers = hooks.answers(task.id).map((a) => `Q: ${a.question}\nA: ${a.answer}`);
    await this.dispatch(task, state, false, [resumePrompt(task.id), ...answers].join('\n\n'));
  }

  /** Owner pause: nothing new is dispatched; active runs finish. Resume clears the flag. */
  private async ownerPaused(state: OwnerState): Promise<boolean> {
    if (state.pauseRequested) {
      if (state.state !== 'paused_owner') this.deps.event({ action: 'pause', state: 'paused_owner' });
      this.save({ state: 'paused_owner' });
      if (state.afterStep) this.stopAfterStep();
      return true;
    }
    if (state.state !== 'paused_owner') return false;
    this.deps.stopFlag?.clear();
    await this.resumeOwnerHeld();
    this.save({ state: 'running' });
    this.deps.event({ action: 'resume', state: 'running' });
    return false;
  }

  /** Each live run stops after its step; chat sessions are denied by the stop flag. */
  private stopAfterStep(): void {
    this.deps.stopFlag?.set();
    for (const id of this.active.keys()) {
      if (this.stepStopping.has(id)) continue;
      this.stepStopping.add(id);
      this.deps.supervisor.stopAfterStep?.(id);
    }
  }

  /** Runs the owner paused restart with the continue prompt; not a failed attempt. */
  private async resumeOwnerHeld(): Promise<void> {
    const m = this.deps.milestone();
    for (const id of [...this.ownerHeld]) {
      this.ownerHeld.delete(id);
      await this.deps.supervisor.resume(id);
      const task = m?.tasks.find((t) => t.id === id);
      if (task) this.active.set(id, task);
    }
  }

  private async stopping(state: QueueState): Promise<boolean> {
    if (state.stopNow) {
      for (const id of this.active.keys()) await this.deps.supervisor.abort(id, 'Queue stopped');
    }
    if (this.active.size) {
      this.save({ state: 'stopping' });
      return true;
    }
    this.deps.event({ action: 'stop' });
    this.deps.store.release();
    return false;
  }

  private finish(): boolean {
    this.save({ state: 'done' });
    this.deps.event({ action: 'done' });
    this.deps.notify('queue_done', 'queue', 'The queue finished every open milestone.');
    this.deps.store.release();
    return false;
  }

  // Run outcomes

  private async settleRuns(state: QueueState): Promise<void> {
    for (const [id, task] of [...this.active]) {
      const run = this.deps.supervisor.getRun(id);
      if (run && ['spawning_worktree', 'running', 'verifying', 'merging'].includes(run.status)) continue;
      this.active.delete(id);
      if (this.stepStopping.delete(id) && this.taskStatus(id) === 'in_progress') {
        this.ownerHeld.add(id);
        continue;
      }
      if (run?.status === 'paused') {
        this.pause(run.resumeAt ? { limited: true, resumeAt: run.resumeAt } : null);
        continue;
      }
      await this.outcome(task, run, this.deps.store.read());
    }
    this.dropMergedConflicts(state);
  }

  private taskStatus(id: string): string | null {
    return this.deps.milestone()?.tasks.find((t) => t.id === id)?.status ?? null;
  }

  private pendingOf(id: string): QueueTask['pendingQuestion'] {
    return this.deps.milestone()?.tasks.find((t) => t.id === id)?.pendingQuestion;
  }

  private async outcome(task: QueueTask, run: RunnerRecord | null, state: QueueState): Promise<void> {
    const status = this.taskStatus(task.id);
    if (status === 'completed') return this.mergeTask(task.id, state);
    if (status !== 'in_progress') return;
    if (this.deps.questions && this.pendingOf(task.id)) {
      this.waiting.set(task.id, false);
      return;
    }
    if (run?.status === 'aborted') {
      await this.deps.reclaim(task.id);
      this.save({ aborted: [...(state.aborted ?? []), task.id] });
      return;
    }
    const count = state.resumed?.[task.id] ?? 0;
    if (count >= 1) {
      await this.deps.block(task.id, STOPPED_TWICE_REASON);
      return;
    }
    this.save({ resumed: { ...state.resumed, [task.id]: count + 1 } });
    // A fresh dispatch in the same worktree: the work on disk stays.
    await this.dispatch(task, state, false, resumePrompt(task.id));
  }

  private async mergeTask(taskId: string, state: QueueState): Promise<void> {
    const dir = this.deps.ensureBranch(state, requireMilestoneId(state)).worktreeDir;
    const res = await this.deps.merge(taskId, dir);
    if (res.merged) {
      this.deps.event({ action: 'merge', taskId, milestoneId: state.milestoneId });
      return;
    }
    if (res.sentBack) {
      this.clashed(taskId, state);
      return;
    }
    this.save({ unmerged: [...(state.unmerged ?? []), taskId] });
    this.deps.event({ action: 'merge_conflict', taskId, milestoneId: state.milestoneId });
  }

  /** A clash sent the task back in the plan; its stop count starts again. */
  private clashed(taskId: string, state: QueueState): void {
    const resumed = { ...state.resumed };
    delete resumed[taskId];
    this.save({ resumed });
    this.deps.event({ action: 'merge_clash', taskId, milestoneId: state.milestoneId });
  }

  /** The owner merges a conflicted branch by hand; once it is gone the task counts as merged. */
  private dropMergedConflicts(state: QueueState): void {
    const left = (state.unmerged ?? []).filter((id) => !this.deps.branchGone(id));
    if (left.length !== (state.unmerged ?? []).length) this.save({ unmerged: left });
  }

  // Usage limit

  /** Pauses the queue; null or no reset time means wait, then probe. */
  private pause(detection: LimitDetection | null): void {
    const now = this.deps.now();
    const state = this.deps.store.read();
    const parsed = detection?.limited === true && detection.resumeAt !== null;
    const wait = state.probeWaitMs ?? probeWaitMs(0, this.deps.probeStartMs);
    const at = parsed ? (detection as { resumeAt: number }).resumeAt : now + wait;
    const earlier = state.state === 'paused_limit' && state.resumeAt ? Date.parse(state.resumeAt) : 0;
    const resumeAt = Math.max(at, earlier);
    if (!parsed) this.probing = true;
    this.save({ state: 'paused_limit', resumeAt: iso(resumeAt), probeWaitMs: parsed ? state.probeWaitMs : wait });
    this.deps.event({ action: 'pause', state: 'paused_limit', resumeAt: iso(resumeAt) });
    // One notice per pause, however many runs hit the same limit.
    if (this.pauseNoticed || resumeAt - now <= LONG_PAUSE_MS) return;
    this.pauseNoticed = true;
    this.deps.notify('queue_paused', iso(resumeAt), pauseNotice(resumeAt));
  }

  private async whilePaused(state: QueueState): Promise<boolean> {
    const now = this.deps.now();
    await this.refreshPausedClaims(now);
    if (state.resumeAt && now < Date.parse(state.resumeAt)) return true;
    if (this.probing && !(await this.probeOk(state))) return true;
    this.probing = false;
    this.pauseNoticed = false;
    this.save({ state: 'running', resumeAt: undefined, probeWaitMs: undefined });
    await this.resumePaused(state);
    this.deps.event({ action: 'resume', state: 'running' });
    return true;
  }

  private async probeOk(state: QueueState): Promise<boolean> {
    const ok = await this.deps.probe();
    this.deps.event({ action: 'probe', state: ok ? 'running' : 'paused_limit' });
    if (ok) return true;
    const next = Math.min((state.probeWaitMs ?? probeWaitMs(0, this.deps.probeStartMs)) * 2, MAX_PROBE_WAIT_MS);
    this.save({ probeWaitMs: next });
    this.pause(null);
    return false;
  }

  private async refreshPausedClaims(now: number): Promise<void> {
    if (now - this.lastRefreshAt < CLAIM_REFRESH_MS) return;
    this.lastRefreshAt = now;
    for (const run of this.deps.supervisor.listPaused()) await this.deps.refreshClaim(run.taskId);
  }

  /** Paused runs restart oldest first, up to the concurrency. */
  private async resumePaused(state: QueueState): Promise<void> {
    const slots = (state.concurrency ?? 2) - this.active.size;
    const m = this.deps.milestone();
    for (const run of this.deps.supervisor.listPaused().slice(0, Math.max(0, slots))) {
      try {
        await this.deps.supervisor.resume(run.taskId);
      } catch (err: any) {
        // The supervisor's own timer may have resumed it already.
        if (err?.code !== 'TASK_NOT_PAUSED') throw err;
      }
      const task = m?.tasks.find((t) => t.id === run.taskId);
      if (task) this.active.set(task.id, task);
    }
  }

  private async reviewLimited(): Promise<boolean> {
    const reviews = this.deps.reviews;
    const now = this.deps.now();
    if (!reviews?.pending() || now - this.lastReviewAt < REVIEW_EVERY_MS) return false;
    this.lastReviewAt = now;
    const detection = await reviews.run();
    if (!detection.limited) return false;
    this.pause(detection);
    return true;
  }

  // Dispatch

  private available(m: QueueMilestone, state: QueueState): QueueTask[] {
    const done = new Set(m.tasks.filter((t) => SETTLED.includes(t.status)).map((t) => t.id));
    const unmerged = new Set(state.unmerged ?? []);
    const busy = [...this.active.values()];
    const ready = m.tasks
      .filter((t) => t.status === 'pending' && !(state.aborted ?? []).includes(t.id))
      .filter((t) => !isDoc(t) || this.checked.has(m.id))
      .filter((t) => t.dependencies.every((d) => (done.has(d) || !this.inPlan(m, d)) && !unmerged.has(d)))
      .sort((a, b) => a.id.localeCompare(b.id, undefined, { numeric: true }));
    return pickAvailable(ready, busy);
  }

  /** A dependency outside this milestone was settled in an earlier one. */
  private inPlan(m: QueueMilestone, id: string): boolean {
    return m.tasks.some((t) => t.id === id);
  }

  private async fill(m: QueueMilestone, ref: MilestoneBranchRef, state: QueueState): Promise<void> {
    const slots = (state.concurrency ?? 2) - this.active.size;
    for (let i = 0; i < slots; i++) {
      const next = this.available(m, state)[0];
      if (!next) return;
      this.save({ state: 'running' });
      await this.dispatch(next, { ...state, branches: { ...state.branches, [m.id]: ref.branch } }, true);
    }
  }

  private async dispatch(
    task: QueueTask, state: QueueState, claim: boolean, prompt?: string,
  ): Promise<void> {
    const runId = this.deps.newRunId();
    const agent = (!claim && this.agents.get(task.id)) || `run:${runId}`;
    this.agents.set(task.id, agent);
    const milestoneId = requireMilestoneId(state);
    const baseRef = state.branches?.[milestoneId];
    this.active.set(task.id, task);
    try {
      if (claim) await this.deps.claim(task.id, agent);
      await this.deps.supervisor.dispatch({
        taskId: task.id, runId, model: this.deps.model(task) ?? undefined, useWorktree: true,
        baseRef, verify: false, autoMerge: false, env: { NATIV_AGENT_ID: agent }, prompt,
      });
    } catch (err: any) {
      this.active.delete(task.id);
      await this.deps.block(task.id, `The queue could not start the run: ${err?.message ?? err}`);
      return;
    }
    this.deps.event({ action: 'dispatch', taskId: task.id, runId, milestoneId: state.milestoneId });
  }

  // Milestone steps

  private readyToFinish(m: QueueMilestone, state: QueueState): boolean {
    if (this.active.size || (state.unmerged ?? []).length) return false;
    return m.tasks.filter((t) => !isDoc(t)).every((t) => SETTLED.includes(t.status));
  }

  private async finishMilestone(
    m: QueueMilestone, ref: MilestoneBranchRef, state: QueueState,
  ): Promise<boolean> {
    if (this.checkHeld.has(m.id)) return this.holdWith([{ taskId: m.id, why: 'check_failed' }]);
    if (!this.checked.has(m.id)) return this.runCheck(m, ref, state);
    if (!this.docsDone.has(m.id)) {
      const docs = await this.docsStep(m, ref, state);
      if (!docs) return true;
    }
    const outcome = await this.deps.archive(m, ref, this.checked.get(m.id) || m.name);
    if (outcome.status === 'hold') return this.checkFailed(m);
    this.deps.event({ action: 'archive', milestoneId: m.id });
    this.deps.notify('milestone_ready', m.id,
      `${m.id} is ready on ${ref.branch}. Merge it with git merge ${ref.branch}.`);
    if (!outcome.pause) return true;
    this.save({ stopRequested: true });
    return this.stopping(this.deps.store.read());
  }

  private async runCheck(m: QueueMilestone, ref: MilestoneBranchRef, state: QueueState): Promise<boolean> {
    this.save({ state: 'checking' });
    const outcome = await this.deps.check(m, ref, state.fixRounds?.[m.id] ?? 0);
    const fixRounds = { ...state.fixRounds, [m.id]: outcome.fixRounds };
    this.save({ fixRounds, state: 'running' });
    this.deps.event({ action: 'check', milestoneId: m.id, verdict: outcome.status });
    if (outcome.status === 'pass') this.checked.set(m.id, outcome.summary);
    if (outcome.status === 'fixing') {
      this.deps.event({ action: 'fix_round', milestoneId: m.id, count: outcome.added.length });
    }
    if (outcome.status === 'hold') return this.checkFailed(m, outcome.reason);
    if (outcome.status === 'paused') this.pause({ limited: true, resumeAt: outcome.resumeAt });
    return true;
  }

  /** A reason other than 'check_failed' is a message about a setting; the person gets it as is. */
  private checkFailed(m: QueueMilestone, reason = 'check_failed'): boolean {
    this.checkHeld.add(m.id);
    const said = reason === 'check_failed' ? `The check of ${m.id} failed twice.` : reason;
    this.deps.notify('milestone_check_failed', m.id, said);
    return this.holdWith([{ taskId: m.id, why: 'check_failed' }]);
  }

  /** True when the docs are done; false while the documenter task still runs or holds. */
  private async docsStep(m: QueueMilestone, ref: MilestoneBranchRef, state: QueueState): Promise<boolean> {
    const planned = m.tasks.find(isDoc);
    if (!planned) {
      const outcome = await this.deps.documenter(m);
      this.deps.event({ action: 'docs', milestoneId: m.id, taskId: 'taskId' in outcome ? outcome.taskId : undefined });
      if (outcome.status !== 'skipped') return false;
      this.docsDone.add(m.id);
      return true;
    }
    if (planned.status === 'blocked') return !this.holdWith([{ taskId: planned.id, why: 'docs_blocked' }]);
    if (!SETTLED.includes(planned.status)) {
      await this.fill(m, ref, state);
      return false;
    }
    this.docsDone.add(m.id);
    return true;
  }

  // Holds

  private hold(m: QueueMilestone, state: QueueState): void {
    const holds: Hold[] = [];
    for (const t of m.tasks) {
      if (t.status === 'blocked') holds.push({ taskId: t.id, why: isDoc(t) ? 'docs_blocked' : 'blocked' });
      if ((state.aborted ?? []).includes(t.id)) holds.push({ taskId: t.id, why: 'blocked' });
    }
    for (const id of state.unmerged ?? []) holds.push({ taskId: id, why: 'merge_conflict' });
    this.holdWith(holds);
  }

  /** Writes the holds; notifies once per new set. Always true: the queue keeps ticking. */
  private holdWith(holds: Hold[]): boolean {
    this.save({ state: 'holding', holding: holds });
    const key = holds.map((h) => `${h.taskId}:${h.why}`).sort().join(',');
    if (key === this.holdKey) return true;
    this.holdKey = key;
    this.deps.event({ action: 'hold', state: 'holding', count: holds.length });
    const ids = holds.map((h) => `${h.taskId} (${h.why})`).join(', ');
    this.deps.notify('queue_holding', key, `The queue is holding: ${ids || 'nothing can run'}.`);
    return true;
  }
}
