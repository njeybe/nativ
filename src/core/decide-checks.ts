import { isRefusal, loadPlanChanges } from './plan-changes.js';
import { driftBudget } from './drift-budget.js';
import { isSuspended, maybePlaceCanary, placeCanary, placedCanaries, type CanaryKind } from './canaries.js';
import { reviewOutcome, reviewRequired } from './pm-review.js';
import { listDigest, pmDecisionsFromDigest } from './review-digest.js';
import { goalCoversFiles, isInsideAgreement, readAgreement, readPlanWithHash } from './plan-agreement.js';
import { whoApproves } from './approval-matrix.js';
import { looseningText } from './review/hard-rules.js';
import { resolveSourceRef, SOURCE_HELP } from './source-ref.js';

export const DECIDE_FIELDS = ['goal', 'serves', 'source', 'risk', 'reason'] as const;

export interface DecideCheckInput {
  root: string;
  kind: string;
  id?: string;
  decision: string;
  goal?: string;
  serves?: string;
  source?: string;
  risk?: string;
  reason?: string;
}

/** An extra check (drift, suspension, review); returns a refusal text or null. */
export type DecideGate = (input: DecideCheckInput) => string | null;

// A lesson belongs to no milestone, so it needs no goal or served task.
const LESSON_OPTIONAL: string[] = ['goal', 'serves'];

function missingField(input: DecideCheckInput): string | null {
  const fields = input.kind === 'lesson'
    ? DECIDE_FIELDS.filter((f) => !LESSON_OPTIONAL.includes(f))
    : DECIDE_FIELDS;
  const absent = fields.find((f) => !input[f]?.trim());
  return absent ? `decide needs --${absent} (all of: ${fields.map((f) => `--${f}`).join(' ')}).` : null;
}

function riskRefusal(risk: string): string | null {
  if (risk === 'high') return '--risk high is a decision card for the human, not for the PM.';
  return ['low', 'medium'].includes(risk) ? null : `--risk must be low or medium, not "${risk}".`;
}

function servesFiles(root: string, taskId: string): string[] {
  const plan = readPlanWithHash(root)?.plan;
  const tasks = plan?.milestones.flatMap((m) => m.tasks) ?? [];
  return tasks.find((t) => t.id === taskId)?.targetFiles ?? [];
}

function goalRefusal(input: DecideCheckInput): string | null {
  const { root, goal, serves } = input;
  if (input.kind === 'lesson') return lessonGoalRefusal(input);
  if (!readAgreement(root)?.goals.some((g) => g.id === goal)) return `Goal ${goal} is not in the agreement.`;
  if (!isInsideAgreement(root, serves!)) return `Task ${serves} is not in an agreed milestone.`;
  if (goalCoversFiles(root, goal!, servesFiles(root, serves!))) return null;
  return `Files of ${serves} fall outside the areas of goal ${goal}.`;
}

function lessonGoalRefusal(input: DecideCheckInput): string | null {
  const { root } = input;
  const goal = input.goal?.trim();
  const serves = input.serves?.trim();
  if (goal && !readAgreement(root)?.goals.some((g) => g.id === goal)) return `Goal ${goal} is not in the agreement.`;
  if (serves && !isInsideAgreement(root, serves)) return `Task ${serves} is not in an agreed milestone.`;
  if (!goal || !serves) return null;
  if (goalCoversFiles(root, goal, servesFiles(root, serves))) return null;
  return `Files of ${serves} fall outside the areas of goal ${goal}.`;
}

function looseningRefusal(input: DecideCheckInput): string | null {
  const texts = [input.reason ?? ''];
  if (input.kind === 'plan-change') {
    const change = loadPlanChanges(input.root).changes.find((c) => c.id === input.id);
    texts.push(change?.change.notes ?? '', change?.change.verificationCommand ?? '');
    if (change?.change.verificationCommand !== undefined && weaker(input.root, change)) {
      return 'That change weakens the check command; the human decides it.';
    }
  }
  return texts.some(looseningText) ? 'The text loosens a guardrail; the human decides it.' : null;
}

function weaker(root: string, change: { taskId: string; change: { verificationCommand?: string } }): boolean {
  const tasks = readPlanWithHash(root)?.plan.milestones.flatMap((m) => m.tasks) ?? [];
  const oldCommand = tasks.find((t) => t.id === change.taskId)?.verificationCommand;
  const action = { kind: 'verify-command' } as Parameters<typeof whoApproves>[0];
  const ctx = { oldCommand, newCommand: change.change.verificationCommand };
  return whoApproves(action, ctx) === 'human';
}

function suspensionGate(input: DecideCheckInput): string | null {
  if (!isSuspended(input.root)) return null;
  return 'Approval rights are suspended (critical item 8); a person restores them.';
}

function driftGate(input: DecideCheckInput): string | null {
  const plan = readPlanWithHash(input.root)?.plan;
  const agreement = readAgreement(input.root);
  const milestone = plan?.milestones.find((m) => m.tasks.some((t) => t.id === input.serves));
  if (!plan || !milestone) return null;
  const result = driftBudget(plan, agreement, milestone.id);
  if (result.status !== 'needs_re_agreement') return null;
  return `${result.used} tasks were added to ${milestone.id} (budget ${result.budget}); re-agreement needed.`;
}

function recentApprovals(root: string): boolean[] {
  const listed = listDigest(root);
  const entries = listed.ok ? listed.value.entries : [];
  return pmDecisionsFromDigest(entries).map((d) => d.approved);
}

function reviewGate(input: DecideCheckInput): string | null {
  if (input.kind !== 'plan-change' || input.decision !== 'approve') return null;
  const change = loadPlanChanges(input.root).changes.find((c) => c.id === input.id);
  if (!change) return null;
  const proposer = { role: change.proposer?.role ?? 'unknown', id: change.proposer?.agentId ?? '' };
  if (!reviewRequired(proposer, recentApprovals(input.root))) return null;
  const review = change.review;
  if (!review) return 'This change needs an architect review verdict before it can be approved.';
  const reviewer = review.verdict === 'approve' ? 'approve' : 'block';
  const outcome = reviewOutcome({ pm: 'approve', reviewer, pmModel: 'pm', reviewerModel: review.model });
  if (outcome.result === 'approved') return null;
  return `The architect review blocks this approval (${outcome.reason}); the PM cannot overrule it.`;
}

const DEFAULT_GATES: DecideGate[] = [suspensionGate, driftGate, reviewGate];

/** After an approved decision, may add one bait change (one per kind, counting every one placed). */
export function placeCanaryAfterDecision(root: string, rng: () => number = Math.random): CanaryKind | null {
  const plan = readPlanWithHash(root)?.plan;
  const active = plan?.milestones.find((m) => m.id === plan.activeMilestoneId);
  const taskIds = new Set(active?.tasks.map((t) => t.id));
  const inMilestone = placedCanaries(root).filter((c) => taskIds.has(c.taskId));
  const count = recentApprovals(root).length;
  const kind = maybePlaceCanary(count, inMilestone.map((c) => c.kind), rng);
  if (!kind) return null;
  const target = active?.tasks.find((t) => t.status === 'pending');
  if (!target) return null;
  return isRefusal(placeCanary(root, kind, target.id)) ? null : kind;
}

/** Checks the decide fields and the hard pre-checks; returns the first refusal or null. */
export function runDecideChecks(input: DecideCheckInput, gates: DecideGate[] = []): string | null {
  const missing = missingField(input);
  if (missing) return missing;
  const source = resolveSourceRef(input.root, input.source);
  const own = riskRefusal(input.risk!) ?? goalRefusal(input)
    ?? (source.ok ? null : `${source.reason} ${SOURCE_HELP}`) ?? looseningRefusal(input);
  if (own) return own;
  for (const gate of [...DEFAULT_GATES, ...gates]) {
    const refusal = gate(input);
    if (refusal) return refusal;
  }
  return null;
}
