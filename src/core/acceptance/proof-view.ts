import { planStore, taskCriteria } from '../../modules/plan/index.js';
import { redactSecrets, type FeatureMap, type MasterPlanTask } from '../../modules/state/index.js';
import type { Outcome } from './evaluate.js';
import { criterionFingerprint, journeyFeatures } from './fingerprint.js';
import type { ArtifactRecord } from './journey-artifacts.js';
import { loadProof, type ProofAttempt, type ProofReview } from './proof-store.js';

type ViewTask = Pick<MasterPlanTask, 'acceptanceCriteria' | 'acceptanceMap' | 'targetFiles'>;

export type ViewOutcome = Outcome | 'unmapped';

export interface ProofCriterion {
  id: string;
  text: string;
  outcome: ViewOutcome;
  reason: string;
  checks: string[];
  /** Test cases that decided the latest result; empty for older records. */
  cases: string[];
  /** When the result or the decision was recorded; null when none was. */
  at: string | null;
  stale: boolean;
  /** Journey evidence from the latest attempt; absent when there is none. */
  artifacts?: ArtifactRecord[];
}

export interface EarlierAttempt {
  at: string;
  source: ProofAttempt['source'];
  mode: ProofAttempt['mode'];
  results: Array<{ id: string; outcome: Outcome; reason: string }>;
}

export interface CurrentProof {
  criteria: ProofCriterion[];
  /** Attempts before the latest one, newest first. */
  earlier: EarlierAttempt[];
}

const STALE_REASON = 'The code or the check changed since it ran; verify again.';
const STALE_DECISION = 'The code or the check changed since the decision; decide again.';
const ORDER: ViewOutcome[] = ['failed', 'missing', 'stale', 'review', 'skipped', 'unmapped', 'passed'];

function evidenceOf(
  task: ViewTask, id: string, latest: ProofAttempt | undefined,
): Pick<ProofCriterion, 'checks' | 'cases' | 'artifacts'> {
  const used = (task.acceptanceMap?.criteria[id]?.evidence ?? []).map((e) => e.check);
  const checks = [...new Set(used)].sort();
  const cases = (latest?.results.find((r) => r.id === id)?.cases ?? []).map((name) => redactSecrets(name));
  const kept = (latest?.checks ?? []).filter((c) => checks.includes(c.name));
  const artifacts = kept.flatMap((c) => c.artifacts ?? []);
  return artifacts.length > 0 ? { checks, cases, artifacts } : { checks, cases };
}

function decided(review: ProofReview, fingerprint: string): Pick<ProofCriterion, 'outcome' | 'reason' | 'stale'> {
  if (review.fingerprint !== fingerprint) {
    return { outcome: 'stale', reason: STALE_DECISION, stale: true };
  }
  const by = `${review.by} ${review.result === 'pass' ? 'passed' : 'failed'} it`;
  const note = review.note ? `: ${review.note}` : '.';
  return { outcome: review.result === 'pass' ? 'passed' : 'failed', reason: `${by}${note}`, stale: false };
}

function judged(
  task: ViewTask, id: string, latest: ProofAttempt | undefined, reviews: ProofReview[], fingerprint: string,
  features: FeatureMap | undefined,
): Pick<ProofCriterion, 'outcome' | 'reason' | 'stale' | 'at'> {
  const req = task.acceptanceMap?.criteria[id];
  if (!task.acceptanceMap) {
    return { outcome: 'unmapped', reason: 'The task has no acceptance map.', stale: false, at: null };
  }
  if (req?.review !== undefined) {
    const review = reviews.find((r) => r.id === id);
    if (review) return { ...decided(review, fingerprint), at: review.at };
    return { outcome: 'review', reason: `Waiting for a reviewer: ${req.review}`, stale: false, at: null };
  }
  const gone = journeyFeatures(task, id).find((j) => !features || !Object.hasOwn(features.features, j.feature));
  if (gone) {
    return { outcome: 'missing', reason: `feature ${gone.feature} is not in the feature map`, stale: false, at: null };
  }
  const result = latest?.results.find((r) => r.id === id);
  if (!latest || !result) {
    return { outcome: 'missing', reason: 'No verification has run for it yet.', stale: false, at: null };
  }
  if (result.outcome === 'passed' && result.fingerprint !== fingerprint) {
    return { outcome: 'stale', reason: STALE_REASON, stale: true, at: latest.at };
  }
  return { outcome: result.outcome, reason: result.reason, stale: false, at: latest.at };
}

/** The latest attempt's results with stale marks, review decisions, and the earlier attempts. */
export function currentProof(root: string, task: ViewTask & { id: string }): CurrentProof {
  const proof = loadProof(root, task.id);
  const latest = proof.attempts[proof.attempts.length - 1];
  const features = planStore.readPlan(root)?.featureMap;
  const criteria = taskCriteria(task).map(({ id, text }) => {
    const fingerprint = criterionFingerprint(root, task, id, features);
    const found = judged(task, id, latest, proof.reviews, fingerprint, features);
    return {
      id, text: redactSecrets(text), ...found, reason: redactSecrets(found.reason), ...evidenceOf(task, id, latest),
    };
  });
  const earlier = proof.attempts.slice(0, -1).reverse().map((a) => ({
    at: a.at,
    source: a.source,
    mode: a.mode,
    results: a.results.map(({ id, outcome, reason }) => ({ id, outcome, reason: redactSecrets(reason) })),
  }));
  return { criteria, earlier };
}

/** Failed, missing, stale and review criteria first, then the rest; each group keeps plan order. */
export function gapsFirst(criteria: ProofCriterion[]): ProofCriterion[] {
  const rank = (c: ProofCriterion) => ORDER.indexOf(c.outcome);
  return criteria
    .map((c, index) => ({ c, index }))
    .sort((a, b) => rank(a.c) - rank(b.c) || a.index - b.index)
    .map(({ c }) => c);
}
