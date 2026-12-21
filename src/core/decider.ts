import { HIDDEN_AND_NEWLINE } from './hidden-chars.js';
import { redactSecrets } from './redact.js';

/** nativ · Who decided a proposal and who proposed it (design/agent-approvals.md#records). */

export type Decider =
  | { kind: 'person'; name?: string; via: 'cli' | 'studio' }
  | {
      kind: 'agent'; role: 'architect' | 'verifier' | 'triage' | 'pm'; provider: string; model: string;
      reviewId?: string; claimed?: true; delegationId?: string;
    }
  | { kind: 'rule'; rule: string };

export interface Proposer {
  role?: string; agentId?: string; runId?: string; taskId?: string; direct?: true;
}

export const REVIEW_REASONS = [
  'fits', 'duplicate', 'contradicts-contract', 'not-a-fact', 'too-broad', 'contract-change',
  'unsafe-scope', 'stale', 'unrelated', 'needs-owner', 'split-evidence', 'follow-nativ',
  'follow-codebase', 'attempts', 'secret-text', 'unclear-answer', 'reviewer-failed', 'undone',
] as const;
export type ReviewReason = (typeof REVIEW_REASONS)[number];

export interface ReviewState {
  id: string;
  at: string;
  role: string;
  model: string;
  verdict: 'approve' | 'reject' | 'human';
  reason: ReviewReason;
  /** No agent reviews the record again. */
  held?: true;
  /** Why a rule held it, redacted and capped at 300 characters. */
  note?: string;
}

export type DecidedVia = 'cli' | 'studio' | 'agent' | 'rule';

const MAX_FIELD = 64;
const MAX_NOTE = 300;

/** A held-review note: one line, secrets redacted, at most 300 characters. */
export function cleanReviewNote(note: string | undefined): string | undefined {
  const text = redactSecrets((note ?? '').replace(HIDDEN_AND_NEWLINE, ' ')).trim().slice(0, MAX_NOTE);
  return text || undefined;
}

function cleanField(v: string | undefined): string | undefined {
  const t = v?.replace(HIDDEN_AND_NEWLINE, ' ').trim().slice(0, MAX_FIELD);
  return t || undefined;
}

/** The proposer as the environment names it at propose time; only routes the reviewer swap. */
export function proposerFromEnv(env: NodeJS.ProcessEnv = process.env): Proposer | undefined {
  const proposer: Proposer = {};
  const role = cleanField(env.NATIV_ROLE);
  const agentId = cleanField(env.NATIV_AGENT_ID);
  const runId = cleanField(env.NATIV_RUN_ID);
  const taskId = cleanField(env.NATIV_TASK_ID);
  if (role) proposer.role = role;
  if (agentId) proposer.agentId = agentId;
  if (runId) proposer.runId = runId;
  if (taskId) proposer.taskId = taskId;
  return Object.keys(proposer).length ? proposer : undefined;
}

/** A short display string for a decider. */
export function deciderLabel(d: Decider): string {
  if (d.kind === 'person') return d.name || 'a person';
  if (d.kind === 'agent') return `${d.role} agent (${d.model})`;
  return `rule ${d.rule}`;
}

export function deciderVia(d: Decider): DecidedVia {
  return d.kind === 'person' ? d.via : d.kind;
}

/** A free-text `by` from an older caller becomes a person decider. */
export function personFromBy(by: string | undefined, via: 'cli' | 'studio' = 'cli'): Decider | undefined {
  const name = cleanField(by);
  return name ? { kind: 'person', name, via } : undefined;
}
