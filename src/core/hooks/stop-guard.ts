// Stop guards: an agent about to end its turn with nativ work still open is sent back once, through Claude
// Code's Stop and SubagentStop hooks. The verdict is pure; the hook command reads the facts and prints it.
import fs from 'node:fs';
import path from 'node:path';
import {
  parseJsonLoose, resolveState, statePath, withFileLockSync, writeJsonAtomicSync,
  type MasterPlan, type MasterPlanTask, type TaskClaims,
} from '../../modules/state/index.js';
import { isSettled } from '../../modules/plan/index.js';

export interface StopEvent {
  /** 'stop' ends the main session's turn; 'subagent-stop' ends a sub-agent. */
  event: 'stop' | 'subagent-stop';
  session: string;
  /** The sub-agent's id; empty for the main session. */
  agent: string;
  /** This stop already follows a stop hook's block, so it is never blocked again. */
  active: boolean;
  /** The main session is the project manager (no other NATIV_ROLE is set). */
  pm: boolean;
}

export interface StopFacts {
  plan: MasterPlan | null;
  claims: TaskClaims;
  /** Milestones the project manager was already sent back for. */
  nudged: Set<string>;
  /** The queue closes milestones itself while it holds its lock. */
  queueHeld: boolean;
  now: number;
}

export type StopVerdict = { block: false } | { block: true; reason: string; nudge?: string };

/** A milestone finished longer ago than this is history, not something to close now. */
export const RECENT_MILESTONE_MS = 24 * 60 * 60 * 1000;
const QUESTION_CHARS = 300;
const ALLOW: StopVerdict = { block: false };

export function stopVerdict(stop: StopEvent, facts: StopFacts): StopVerdict {
  if (stop.active || !facts.plan) return ALLOW;
  const tasks = facts.plan.milestones.flatMap((m) => m.tasks);
  if (stop.event === 'subagent-stop') return workerVerdict(stop, facts.claims, tasks);
  return stop.pm ? pmVerdict(facts, tasks) : ALLOW;
}

// A sub-agent that started a task may not leave it in progress, unless it asked a question and waits.
function workerVerdict(stop: StopEvent, claims: TaskClaims, tasks: MasterPlanTask[]): StopVerdict {
  if (!stop.agent) return ALLOW;
  const open = tasks.find((t) => t.status === 'in_progress' && !t.pendingQuestion
    && claims[t.id]?.agent === stop.agent && claims[t.id]?.session === stop.session);
  if (!open) return ALLOW;
  const id = open.id;
  return {
    block: true,
    reason: `Task ${id} is still in progress. Before you stop, finish it with \`nativ task complete ${id}\`, `
      + `or say why you cannot with \`nativ task block ${id} --reason "<why>"\`. A contract gap is `
      + `\`nativ task escalate ${id}\`, and a question for the project manager is \`nativ task ask ${id} "<question>"\`.`,
  };
}

function pmVerdict(facts: StopFacts, tasks: MasterPlanTask[]): StopVerdict {
  const asked = tasks.find((t) => t.pendingQuestion && !isSettled(t));
  if (asked?.pendingQuestion) {
    const question = asked.pendingQuestion.question.replace(/\s+/g, ' ').trim().slice(0, QUESTION_CHARS);
    return {
      block: true,
      reason: `A worker is waiting for your answer on ${asked.id}: "${question}". Answer it with `
        + `\`nativ task answer ${asked.id} "<answer>" --source <where it came from>\`, or escalate the task `
        + 'if you cannot answer. Then carry on.',
    };
  }
  const done = facts.queueHeld ? undefined : finishedMilestone(facts);
  if (!done) return ALLOW;
  return {
    block: true,
    nudge: done.id,
    reason: `Milestone ${done.id} (${done.name}) has every task done but is not closed. Ask the verifier for `
      + 'the milestone check; when it passes, run the documenter, then '
      + `\`nativ milestone archive ${done.id} --summary "<one line>"\`. If the owner asked to skip this, say so and stop.`,
  };
}

// The first milestone whose tasks are all done or dropped, finished recently and never nudged before.
function finishedMilestone(facts: StopFacts): MasterPlan['milestones'][number] | undefined {
  return facts.plan?.milestones.find((m) => {
    if (m.archived || !m.tasks.length || facts.nudged.has(m.id)) return false;
    if (!m.tasks.every((t) => t.status === 'completed' || t.status === 'dropped')) return false;
    if (!m.tasks.some((t) => t.status === 'completed')) return false;
    const last = Math.max(...m.tasks.map((t) => Date.parse(t.completedAt ?? '') || 0));
    return last > 0 && facts.now - last < RECENT_MILESTONE_MS;
  });
}

/** Older nudges are dropped past this, so the file stays small. */
export const MAX_STOP_NUDGES = 200;

function nudgesFile(root: string): string {
  return statePath(resolveState(root), 'stopNudges');
}

function readNudgeMap(file: string): Record<string, string> {
  try {
    const raw = parseJsonLoose<Record<string, unknown>>(fs.readFileSync(file, 'utf8'));
    return Object.fromEntries(Object.entries(raw ?? {}).filter((e): e is [string, string] => typeof e[1] === 'string'));
  } catch {
    return {};
  }
}

/** Milestones the project manager was already sent back for; unreadable state gives none. */
export function readStopNudges(root: string): Set<string> {
  return new Set(Object.keys(readNudgeMap(nudgesFile(root))));
}

/** Records that the project manager was sent back for a milestone, so it happens once. Never throws. */
export function recordStopNudge(root: string, milestoneId: string, at: string): boolean {
  const file = nudgesFile(root);
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    withFileLockSync(file, () => {
      const entries = Object.entries({ ...readNudgeMap(file), [milestoneId]: at });
      writeJsonAtomicSync(file, Object.fromEntries(entries.slice(-MAX_STOP_NUDGES)));
    });
    return true;
  } catch {
    return false;
  }
}
