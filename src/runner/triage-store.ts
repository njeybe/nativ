import fs from 'node:fs';
import path from 'node:path';
import { escalationNeedsOwner, escalationStore } from '../modules/governance/index.js';
import { planStore } from '../modules/plan/index.js';
import { PlanSaveError } from '../modules/state/index.js';
import type { CandidatePatch, SelfHealingEscalationRecord } from '../modules/contracts/index.js';
import type {
  HumanDecisionCard,
  TriageClassification,
  TriageEvaluation,
  TriageSource,
} from '../core/tier1-liaison.js';

export const ESCALATION_ID = /^[A-Za-z0-9_-]{1,64}$/;

/** Latest Tier 1 verdict, stored on the escalation so Studio and the architect can show it after a reload. */
export interface TriageSnapshot {
  evaluatedAt: string;
  provider: string;
  model: string;
  source: TriageSource;
  latencyMs: number;
  classification: TriageClassification;
  reasoning: string;
  autoPatchApplied: boolean;
  unblockedTaskId: string | null;
  guardrails: string[];
  resolution?: { summary: string; patch: CandidatePatch; proofPassed: boolean; proposalId?: string };
  humanCard?: HumanDecisionCard;
}

/** The product owner's pick from a decision card. Acting on it stays with the approve/reject gate. */
export interface HumanDecision {
  optionId: string;
  label: string;
  outcome?: string;
  instructions?: string;
  decidedAt: string;
  decidedVia: 'cli';
}

export type TriagedEscalationRecord = SelfHealingEscalationRecord & {
  triage?: TriageSnapshot;
  classification?: TriageClassification;
  riskLevel?: TriageEvaluation['riskLevel'];
  humanDecision?: HumanDecision;
};

export interface TriageFinalization {
  taskId: string | null;
  unblockedTaskId: string | null;
  persisted: boolean;
}

export function mutateEscalation(
  root: string,
  escalationId: string,
  mutate: (record: TriagedEscalationRecord) => void,
): boolean {
  return escalationStore.mutateRecord<TriagedEscalationRecord>(root, escalationId, mutate);
}

/** Moves a blocked task back to pending so it can be dispatched again. False when it was not blocked. */
export async function unblockTask(root: string, taskId: string, note: string): Promise<boolean> {
  if (!fs.existsSync(planStore.planStorePath(root))) return false;
  const result = await planStore.edit(root, (plan) => {
    const task = plan.milestones.flatMap((m) => m.tasks ?? []).find((t) => t.id === taskId);
    if (!task || task.status !== 'blocked') return 'not blocked';
    task.status = 'pending';
    task.notes = note;
    return null;
  });
  return result.ok;
}

/**
 * Only pending escalations may be triaged: re-running a resolved one could re-apply its proposal.
 * Returns an error message, or null when the escalation can be evaluated.
 */
export function triageBlocker(root: string, escalationId: string): string | null {
  const record = escalationStore.loadEscalationFile(root, path.basename(root))
    .escalations.find((e) => e?.id === escalationId);
  if (!record) return `Escalation "${escalationId}" not found in .ai/escalation.json`;
  if (record.status !== 'pending_review') return `Escalation "${escalationId}" is already ${record.status}`;
  if ((record.stage ?? 'architect') === 'architect' || escalationNeedsOwner(record)) return null;
  return `Escalation "${escalationId}" is stage ${record.stage}: the PM settles it first (settle step), not triage`;
}

/** The patch is stored but the task is still blocked: the message says what is stored and how to finish. */
export function patchAppliedError(err: PlanSaveError, taskId: string): PlanSaveError {
  const text = `The proposed fix was applied, but task ${taskId} is still blocked `
    + `because the plan could not be saved: ${err.reason}. Do not approve it again. `
    + `Release the task with nativ task start ${taskId} --force in a terminal, then reject the escalation.`;
  return new PlanSaveError(err.cause, text);
}

/**
 * After an evaluation: unblocks the task and closes the escalation when a patch was auto-applied,
 * then stores the verdict on the escalation. Throws PlanSaveError when the applied patch leaves the
 * task blocked because the plan could not be saved; any other bookkeeping failure is reported through
 * `persisted: false`, so it never hides an applied patch.
 */
export async function finalizeTriage(root: string, evaluation: TriageEvaluation): Promise<TriageFinalization> {
  let taskId: string | null = null;
  let unblockedTaskId: string | null = null;
  let persisted = false;
  try {
    taskId = escalationStore.loadEscalationFile(root, path.basename(root))
      .escalations.find((e) => e?.id === evaluation.escalationId)?.taskId ?? null;
    if (evaluation.autoPatchApplied && taskId) {
      const reason = evaluation.resolution?.summary ?? 'contract patch applied';
      const note = `Unblocked by Tier 1 auto-resolution of ${evaluation.escalationId}: ${reason}`;
      if (await unblockTask(root, taskId, note)) {
        unblockedTaskId = taskId;
      }
    }
    const snapshot: TriageSnapshot = {
      evaluatedAt: new Date().toISOString(),
      provider: evaluation.provider,
      model: evaluation.model,
      source: evaluation.source,
      latencyMs: evaluation.latencyMs,
      classification: evaluation.classification,
      reasoning: evaluation.reasoning,
      autoPatchApplied: evaluation.autoPatchApplied,
      unblockedTaskId,
      guardrails: evaluation.guardrails,
      ...(evaluation.resolution
        ? {
            resolution: {
              summary: evaluation.resolution.summary,
              patch: evaluation.resolution.patch,
              proofPassed: evaluation.resolution.proof.passed,
              ...(evaluation.resolution.proposalId ? { proposalId: evaluation.resolution.proposalId } : {}),
            },
          }
        : {}),
      ...(evaluation.humanCard ? { humanCard: evaluation.humanCard } : {}),
    };
    persisted = mutateEscalation(root, evaluation.escalationId, (record) => {
      record.triage = snapshot;
      record.classification = evaluation.classification;
      record.riskLevel = evaluation.riskLevel;
      if (evaluation.autoPatchApplied && record.status === 'pending_review') {
        const closed = record as TriagedEscalationRecord & { resolvedAt?: string; resolution?: unknown };
        closed.status = 'resolved';
        closed.resolutionNotes = `Auto-resolved by Tier 1 (${evaluation.model}): `
          + `${evaluation.resolution?.summary ?? 'contract patch applied'}`;
        closed.resolvedAt = snapshot.evaluatedAt;
        closed.resolution = {
          decision: 'approve', proposalApplied: true, ruleId: 'TIER1_AUTO_RESOLVED', unblockedTaskId,
        };
      }
    });
  } catch (err) {
    if (err instanceof PlanSaveError && taskId) throw patchAppliedError(err, taskId);
    if (err instanceof PlanSaveError) throw err;
    // Reported through `persisted: false`.
  }
  return { taskId, unblockedTaskId, persisted };
}

export function recordHumanDecision(root: string, escalationId: string, decision: HumanDecision): boolean {
  return mutateEscalation(root, escalationId, (record) => {
    record.humanDecision = decision;
  });
}
