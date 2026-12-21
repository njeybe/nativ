// Finding use cases: file one finding against a task, and record the verifier's verdict. No free text is stored.
import crypto from 'node:crypto';
import path from 'node:path';
import {
  loadPlan, redactSecrets, resolveMainRoot, resolveState, statePath, type MasterPlanTask,
} from '../modules/state/index.js';
import { criterionFingerprint, recordReview } from '../modules/gate/index.js';
import { appendEvent, EVENT_LOG_VERSION, readEvents } from '../modules/insights/index.js';
import { FINDING_OUTCOMES, FINDING_REASON_KINDS } from '../modules/insights/index.js';
import type { FindingAnswerData, FindingData, VerdictData } from '../modules/insights/index.js';
import { refused, type Refused } from './task-shared.js';

export const FINDING_KINDS = [
  'defect', 'missed-criteria', 'contract', 'test-gap', 'security', 'style',
  'harness-gap',
] as const;
export const FINDING_SEVERITIES = ['high', 'medium', 'low'] as const;

export interface FindingInput {
  dir?: string;
  taskId: string;
  kind?: string;
  severity?: string;
  file?: string;
}

export type FindingResult = { ok: true; id: string } | Refused;

function taskExists(root: string, taskId: string): boolean {
  const plan = loadPlan(statePath(resolveState(root), 'plan'));
  if (!plan) return false;
  return plan.milestones.some(
    (m) => m.tasks.some((t) => t.id === taskId) || m.archived?.taskIds.includes(taskId),
  );
}

export function addFinding(input: FindingInput): FindingResult {
  const root = resolveMainRoot(path.resolve(input.dir || process.cwd()));
  const { taskId, kind, severity, file } = input;
  if (!FINDING_KINDS.includes(kind as any)) {
    return refused('bad_kind', `Unknown kind "${kind}". Use one of: ${FINDING_KINDS.join(', ')}`);
  }
  if (!FINDING_SEVERITIES.includes(severity as any)) {
    return refused('bad_severity', `Unknown severity "${severity}". Use one of: ${FINDING_SEVERITIES.join(', ')}`);
  }
  if (!taskExists(root, taskId)) {
    return refused('not_found', `Task [${taskId}] not found in the plan or its archives`);
  }
  const id = `f-${crypto.randomBytes(3).toString('hex')}`;
  const data = { id, kind, severity, ...(file ? { path: file } : {}) } as FindingData;
  const lane = `cli:${process.env.NATIV_AGENT_ID || 'terminal'}`;
  appendEvent(root, {
    v: EVENT_LOG_VERSION,
    at: new Date().toISOString(),
    src: 'cli',
    lane: { id: lane },
    task: { id: taskId, via: 'command' },
    kind: 'finding',
    data,
  });
  return { ok: true, id };
}

export const VERDICT_RESULTS = ['pass', 'fail'] as const;

export interface VerdictInput {
  dir?: string;
  taskId: string;
  result?: string;
  /** Decides this review criterion of the task instead of the task as a whole. */
  criterion?: string;
  note?: string;
}

const NOTE_MAX = 300;
const NOT_DECIDER = 'Only the verifier, the project manager or the owner decides a review criterion.';

export type VerdictResult = { ok: true; data: VerdictData } | Refused;

/** Open findings filed for the task since its latest `task complete`, by severity. */
export function roundFindings(root: string, taskId: string): VerdictData['findings'] {
  let round = new Map<string, FindingData['severity']>();
  for (const e of readEvents(root).events) {
    if (e.task?.id !== taskId) continue;
    if (e.kind === 'task' && e.data.action === 'complete') {
      round = new Map();
    } else if (e.kind === 'finding-answer') {
      round.delete(e.data.id);
    } else if (e.kind === 'finding') {
      round.set(e.data.id, e.data.severity);
    }
  }
  const counts = { high: 0, medium: 0, low: 0 };
  for (const severity of round.values()) {
    if (severity in counts) counts[severity]++;
  }
  return counts;
}

export interface FindingAnswerInput {
  dir?: string;
  findingId: string;
  as?: string;
  reasonKind?: string;
}

/** Whether this process runs as a worker or verifier rather than the PM or the owner. */
function agentCaller(): boolean {
  const role = process.env.NATIV_ROLE?.trim();
  if (role) return role !== 'pm';
  return Boolean(process.env.NATIV_RUN_ID?.trim() || process.env.NATIV_TASK_ID?.trim());
}

/** Closes a finding as accepted or declined with a reason kind; PM or owner only, no free text. */
export function answerFinding(input: FindingAnswerInput): FindingResult {
  const root = resolveMainRoot(path.resolve(input.dir || process.cwd()));
  const { findingId, as, reasonKind } = input;
  if (agentCaller()) {
    return refused('pm_only', 'Only the project manager or the owner can answer a finding.');
  }
  if (!FINDING_OUTCOMES.includes(as as any)) {
    return refused('bad_outcome', `Unknown outcome "${as}". Use one of: ${FINDING_OUTCOMES.join(', ')}`);
  }
  if (!FINDING_REASON_KINDS.includes(reasonKind as any)) {
    return refused('bad_reason_kind',
      `Unknown reason kind "${reasonKind}". Use one of: ${FINDING_REASON_KINDS.join(', ')}`);
  }
  const filed = readEvents(root).events.find(
    (e) => e.kind === 'finding' && e.data.id === findingId,
  );
  if (!filed || filed.kind !== 'finding') {
    return refused('not_found', `Finding [${findingId}] not found`);
  }
  const data: FindingAnswerData = {
    id: filed.data.id,
    kind: filed.data.kind,
    severity: filed.data.severity,
    outcome: as as FindingAnswerData['outcome'],
    reasonKind: reasonKind as FindingAnswerData['reasonKind'],
  };
  appendEvent(root, {
    v: EVENT_LOG_VERSION,
    at: new Date().toISOString(),
    src: 'cli',
    lane: { id: `cli:${process.env.NATIV_AGENT_ID || 'terminal'}` },
    task: filed.task,
    kind: 'finding-answer',
    data,
  });
  return { ok: true, id: findingId };
}

/** The verifier, the PM or a person at a terminal; not a worker and not a runner child. */
function mayDecideCriterion(): boolean {
  const role = process.env.NATIV_ROLE?.trim();
  if (role) return role === 'verifier' || role === 'pm';
  return !process.env.NATIV_RUN_ID?.trim() && !process.env.NATIV_TASK_ID?.trim();
}

function liveTask(root: string, taskId: string): MasterPlanTask | undefined {
  const plan = loadPlan(statePath(resolveState(root), 'plan'));
  return plan?.milestones.flatMap((m) => m.tasks).find((t) => t.id === taskId);
}

function cleanNote(note: string | undefined): string | undefined {
  const text = redactSecrets((note ?? '').replace(/\s+/g, ' ').trim()).slice(0, NOTE_MAX);
  return text || undefined;
}

/** Records a decision on one review criterion; its fingerprint ties it to the code it judged. */
function decideCriterion(root: string, input: VerdictInput, id: string): VerdictResult {
  const { taskId, result } = input;
  if (!mayDecideCriterion()) return refused('not_decider', NOT_DECIDER);
  const task = liveTask(root, taskId);
  if (!task) return refused('not_found', `Task [${taskId}] is not in the live plan.`);
  if (task.acceptanceMap?.criteria[id]?.review === undefined) {
    return refused('not_review', `[${id}] is not a review criterion of task [${taskId}].`);
  }
  const decision = result as VerdictData['result'];
  const note = cleanNote(input.note);
  const by = process.env.NATIV_ROLE?.trim() || 'owner';
  const fingerprint = criterionFingerprint(root, task, id);
  recordReview(root, taskId, {
    id, result: decision, at: new Date().toISOString(), by, fingerprint, ...(note ? { note } : {}),
  });
  const data = { result: decision, findings: roundFindings(root, taskId), criterion: id } as VerdictData;
  appendEvent(root, {
    v: EVENT_LOG_VERSION,
    at: new Date().toISOString(),
    src: 'cli',
    lane: { id: `cli:${process.env.NATIV_AGENT_ID || 'terminal'}` },
    task: { id: taskId, via: 'command' },
    kind: 'verdict',
    data,
  });
  return { ok: true, data };
}

/**
 * Records the verifier's verdict on a task. A fail must point at filed findings, so it is refused
 * until at least one finding was filed since the task last completed. No free text is stored.
 */
export function addVerdict(input: VerdictInput): VerdictResult {
  const root = resolveMainRoot(path.resolve(input.dir || process.cwd()));
  const { taskId, result } = input;
  if (!VERDICT_RESULTS.includes(result as any)) {
    return refused('bad_result', `Unknown result "${result}". Use pass or fail.`);
  }
  if (!taskExists(root, taskId)) {
    return refused('not_found', `Task [${taskId}] not found in the plan or its archives`);
  }
  if (input.criterion) return decideCriterion(root, input, input.criterion);
  const findings = roundFindings(root, taskId);
  if (result === 'fail' && findings.high + findings.medium + findings.low === 0) {
    return refused('no_findings', `File each defect first with nativ finding add ${taskId}; a fail verdict `
      + 'counts the findings filed since the task last completed.');
  }
  const data: VerdictData = { result: result as VerdictData['result'], findings };
  appendEvent(root, {
    v: EVENT_LOG_VERSION,
    at: new Date().toISOString(),
    src: 'cli',
    lane: { id: `cli:${process.env.NATIV_AGENT_ID || 'terminal'}` },
    task: { id: taskId, via: 'command' },
    kind: 'verdict',
    data,
  });
  return { ok: true, data };
}
