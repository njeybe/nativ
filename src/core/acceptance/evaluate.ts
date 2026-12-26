import { kindSatisfies, taskCriteria } from '../../modules/plan/index.js';
import type {
  AcceptanceCheck, AcceptanceMap, CriterionRequirement, EvidenceEntry, MasterPlanTask,
} from '../../modules/state/index.js';
import {
  failedPropertyReason, fewRunsNext, fewRunsReason, tooFewRuns, type PropertyRun,
} from './property-run.js';
import { kindMeets, type TaskPolicy } from './policy.js';
import type { TestCase } from './reports.js';

export type Outcome = 'passed' | 'failed' | 'missing' | 'skipped' | 'stale' | 'review';

export interface CriterionResult {
  id: string;
  text: string;
  outcome: Outcome;
  /** Why, in one sentence. */
  reason: string;
  /** What to do next; the hint, or one built from the evidence entry. */
  next?: string;
  checks: string[];
  /** The test cases that decided it, by name. */
  cases: string[];
}

/** What one check did in one run; `cases` is null when its report could not be read. */
export interface CheckRun {
  name: string;
  exitCode: number;
  error?: string;
  cases: TestCase[] | null;
  durationMs: number;
  seed?: number;
  /** Set for a property check: its seed, run count and any failure it showed. */
  property?: PropertyRun;
  /** Set when the tool the check needs is not installed: the criterion is missing, not failed. */
  missing?: string;
}

/** What a check did on the commit the task started from; `run` is null when that run never happened. */
export interface RegressionRun {
  name: string;
  run: CheckRun | null;
  /** Set when there was nothing to compare with, so the entry is missing, not failed. */
  missing?: boolean;
  reason?: string;
}

export interface ReviewDecision {
  id: string;
  result: 'pass' | 'fail';
}

type Judgement = Pick<CriterionResult, 'outcome' | 'reason' | 'checks' | 'cases'> & { next?: string };

const WORST: Outcome[] = ['failed', 'missing', 'skipped', 'passed'];
const NO_REPORT_PASS = ['static-config', 'docs', 'probe'];
const MAX_CASES = 20;

function build(outcome: Outcome, reason: string, check: string, cases: string[] = []): Judgement {
  return { outcome, reason, checks: [check], cases: cases.slice(0, MAX_CASES) };
}

function where(check: AcceptanceCheck | undefined, name: string): string {
  const files = check?.files?.join(', ');
  return files ? files : `the files of check ${name}`;
}

function nextFor(entry: EvidenceEntry, check: AcceptanceCheck | undefined, text?: string): string {
  const named = text ?? entry.tests?.[0];
  const place = where(check, entry.check);
  if (!named) return `Add or fix a test in ${place}, then run the check again.`;
  return `Add or fix a test whose name contains "${named}" in ${place}, then run the check again.`;
}

function failedRun(run: CheckRun, noReport: boolean): string | null {
  if (run.error) return `Check ${run.name} could not finish: ${run.error}`;
  if (run.exitCode !== 0) return `Check ${run.name} exited with code ${run.exitCode}.`;
  if (run.cases === null && !noReport) return `Check ${run.name} wrote no report.`;
  return null;
}

function judgeCases(
  entry: EvidenceEntry,
  check: AcceptanceCheck,
  tests: string[] | undefined,
  cases: TestCase[],
): Judgement {
  const name = entry.check;
  const texts = tests ?? [];
  const groups = texts.length ? texts.map((t) => cases.filter((c) => c.name.includes(t))) : [cases];
  const matched = [...new Set(groups.flat())];
  const names = matched.map((c) => c.name);
  const bad = matched.find((c) => c.status === 'failed');
  if (bad) {
    const why = bad.message ? `: ${bad.message}` : '';
    return build('failed', `Test "${bad.name}" failed${why}.`, name, names);
  }
  const emptyAt = groups.findIndex((g) => g.length === 0);
  if (emptyAt >= 0 && texts.length) {
    const reason = `No test matched "${texts[emptyAt]}" in check ${name}.`;
    return { ...build('missing', reason, name), next: nextFor(entry, check, texts[emptyAt]) };
  }
  if (matched.length === 0) return build('missing', `The check ${name} ran no tests.`, name);
  if (matched.every((c) => c.status === 'skipped')) {
    return build('skipped', `Every matching test in check ${name} was skipped.`, name, names);
  }
  return build('passed', `Check ${name} passed ${matched.length} matching test(s).`, name, names);
}

function judgeRegression(
  entry: EvidenceEntry, check: AcceptanceCheck, tests: string[] | undefined, reg: RegressionRun | undefined,
): Judgement {
  const name = entry.check;
  const lead = `Regression proof for check ${name}: `;
  const old = reg?.run;
  if (reg?.missing) return build('missing', `${lead}${reg.reason ?? 'no start commit to compare with'}.`, name);
  if (!old) return build('failed', `${lead}${reg?.reason ?? 'the check did not run on the start commit'}.`, name);
  if (check.report === undefined) return build('failed', `${lead}the check has no report to read.`, name);
  if (old.error || old.cases === null) {
    const why = old.error ?? `it errored before running the tests (exit code ${old.exitCode})`;
    return build('failed', `${lead}${why}.`, name);
  }
  const texts = tests ?? [];
  const matched = old.cases.filter((c) => !texts.length || texts.some((t) => c.name.includes(t)));
  if (matched.length === 0) {
    return build('failed', `${lead}the matching tests are absent on the start commit.`, name);
  }
  const names = matched.map((c) => c.name);
  if (matched.some((c) => c.status !== 'failed')) {
    const reason = `${lead}the test passes without the fix, so it does not prove it.`;
    return build('failed', reason, name, names);
  }
  return build('passed', `${lead}${matched.length} matching test(s) failed before the fix and pass now.`, name, names);
}

function withRerun(judged: Judgement, run: CheckRun | undefined, check: AcceptanceCheck): Judgement {
  if (judged.outcome !== 'failed' || run?.seed === undefined) return judged;
  if (run.property) return { ...judged, reason: failedPropertyReason(judged.reason, run.property, check) };
  return { ...judged, reason: `${judged.reason} Rerun: NATIV_TEST_SEED=${run.seed} ${check.run}` };
}

/** A property check that passed with fewer generated inputs than the project minimum is weak. */
function withFewRuns(judged: Judgement, name: string, run: CheckRun | undefined): Judgement {
  const property = run?.property;
  if (judged.outcome !== 'passed' || !property || !tooFewRuns(property)) return judged;
  return { ...build('missing', fewRunsReason(name, property), name), next: fewRunsNext(name, property) };
}

function judgeEntry(
  entry: EvidenceEntry,
  req: CriterionRequirement,
  checks: Record<string, AcceptanceCheck>,
  runs: CheckRun[],
  regressions: RegressionRun[],
): Judgement {
  const check = checks[entry.check];
  const run = runs.find((r) => r.name === entry.check);
  const now = withFewRuns(judgeNow(entry, req, checks, runs), entry.check, run);
  if (!check || now.outcome !== 'passed' || !entry.regression) return withRerun(now, run, check);
  const reg = regressions.find((r) => r.name === entry.check);
  return judgeRegression(entry, check, entry.tests ?? req.tests, reg);
}

function judgeNow(
  entry: EvidenceEntry,
  req: CriterionRequirement,
  checks: Record<string, AcceptanceCheck>,
  runs: CheckRun[],
): Judgement {
  const name = entry.check;
  const check = checks[name];
  const run = runs.find((r) => r.name === name);
  if (!check) return build('missing', `Check ${name} is not in the map.`, name);
  if (!run) return build('missing', `Check ${name} did not run.`, name);
  if (run.missing) return build('missing', run.missing, name);
  const noReport = check.report === undefined;
  const tests = entry.tests ?? req.tests;
  const byCases = noReport ? null : judgeCases(entry, check, tests, run.cases ?? []);
  if (byCases?.outcome === 'failed') return byCases;
  const brokenRun = failedRun(run, noReport);
  if (brokenRun) return build('failed', brokenRun, name);
  if (req.kind && !kindSatisfies(check.kind, req.kind)) {
    const article = /^[aeiou]/.test(req.kind) ? 'an' : 'a';
    const reason = `A ${check.kind} check cannot prove ${article} ${req.kind} criterion.`;
    return build('missing', reason, name);
  }
  if (byCases) return byCases;
  if (NO_REPORT_PASS.includes(check.kind)) return build('passed', `Check ${name} exited 0.`, name);
  return build('missing', `Check ${name} has no report to read.`, name);
}

function withNext(judged: Judgement, entry: EvidenceEntry, check: AcceptanceCheck | undefined): Judgement {
  if (judged.outcome === 'passed' || judged.next) return judged;
  return { ...judged, next: nextFor(entry, check) };
}

function worst(items: Judgement[]): Judgement {
  const checks = [...new Set(items.flatMap((j) => j.checks))];
  const cases = items.flatMap((j) => j.cases);
  for (const outcome of WORST) {
    const found = items.find((j) => j.outcome === outcome);
    if (found) return { ...found, checks, cases };
  }
  return items[0];
}

function alone(outcome: Outcome, reason: string, next?: string): Judgement {
  return { outcome, reason, checks: [], cases: [], ...(next ? { next } : {}) };
}

function judgeCriterion(
  req: CriterionRequirement | undefined,
  checks: Record<string, AcceptanceCheck>,
  runs: CheckRun[],
  regressions: RegressionRun[],
  decision: ReviewDecision | undefined,
): Judgement {
  if (req?.review !== undefined) {
    if (decision?.result === 'pass') return alone('passed', 'A reviewer passed it.');
    if (decision?.result === 'fail') return alone('failed', 'A reviewer failed it.');
    return alone('review', `Waiting for a reviewer: ${req.review}`);
  }
  if (!req?.evidence?.length) {
    const reason = 'No check in the acceptance map proves this criterion.';
    return alone('missing', reason, 'Map this criterion to a check in the acceptance map.');
  }
  const items = req.evidence.map((entry) => {
    return withNext(judgeEntry(entry, req, checks, runs, regressions), entry, checks[entry.check]);
  });
  return worst(items);
}

function article(kind: string): string {
  return /^[aeiou]/.test(kind) ? 'an' : 'a';
}

/** A passed criterion whose checks are all weaker than the policy kind is missing, never better. */
function withPolicyKind(
  judged: Judgement, req: CriterionRequirement | undefined, map: AcceptanceMap | undefined,
  policy: TaskPolicy,
): Judgement {
  const wanted = policy.kind;
  if (!wanted || judged.outcome !== 'passed' || req?.review !== undefined) return judged;
  const kinds = (req?.evidence ?? []).map((e) => map?.checks[e.check]?.kind ?? '');
  if (kinds.some((kind) => kindMeets(kind, wanted))) return judged;
  const what = `${article(wanted)} ${wanted} check`;
  const reason = `policy ${policy.by.kind} needs ${what}`;
  return { ...judged, outcome: 'missing', reason, next: `Map this criterion to ${what}.` };
}

function policyResult(id: string, text: string, reason: string, next: string): CriterionResult {
  return { id, text, outcome: 'missing', reason, next, checks: [], cases: [] };
}

/** One extra result for each requirement of the policy that the map does not meet. */
function policyExtras(
  task: Pick<MasterPlanTask, 'acceptanceMap' | 'changeKind'>, policy: TaskPolicy,
): CriterionResult[] {
  const reqs = Object.values(task.acceptanceMap?.criteria ?? {});
  const extras: CriterionResult[] = [];
  if (policy.review && !reqs.some((r) => r.review !== undefined)) {
    const reason = `policy ${policy.by.review} needs a reviewed criterion`;
    const next = 'Add a criterion with a review in the acceptance map.';
    extras.push(policyResult('POLICY-REVIEW', 'A reviewed criterion', reason, next));
  }
  const hasRegression = reqs.some((r) => (r.evidence ?? []).some((e) => e.regression));
  if (policy.regression && task.changeKind === 'fix' && !hasRegression) {
    const reason = `policy ${policy.by.regression} needs a regression entry`;
    const next = 'Mark an evidence entry with regression: true in the acceptance map.';
    extras.push(policyResult('POLICY-REGRESSION', 'A regression proof', reason, next));
  }
  return extras;
}

export function evaluate(
  task: Pick<MasterPlanTask, 'acceptanceCriteria' | 'acceptanceMap' | 'changeKind'>,
  runs: CheckRun[],
  reviews: ReviewDecision[],
  regressions: RegressionRun[] = [],
  policy?: TaskPolicy,
): CriterionResult[] {
  const map = task.acceptanceMap;
  const results = taskCriteria(task).map(({ id, text }) => {
    const req = map?.criteria[id];
    const decision = reviews.find((r) => r.id === id);
    const found = judgeCriterion(req, map?.checks ?? {}, runs, regressions, decision);
    const judged = policy ? withPolicyKind(found, req, map, policy) : found;
    const next = req?.hint && judged.outcome !== 'passed' && judged.outcome !== 'review' ? req.hint : judged.next;
    const result: CriterionResult = { id, text, ...judged };
    if (next) result.next = next;
    else delete result.next;
    return result;
  });
  return policy ? [...results, ...policyExtras(task, policy)] : results;
}
