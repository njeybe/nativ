import { kindSatisfies, taskCriteria } from '../../modules/plan/index.js';
import type {
  AcceptanceCheck, CriterionRequirement, EvidenceEntry, MasterPlanTask,
} from '../../modules/state/index.js';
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

function judgeEntry(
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
    return withNext(judgeEntry(entry, req, checks, runs), entry, checks[entry.check]);
  });
  return worst(items);
}

export function evaluate(
  task: Pick<MasterPlanTask, 'acceptanceCriteria' | 'acceptanceMap'>,
  runs: CheckRun[],
  reviews: ReviewDecision[],
): CriterionResult[] {
  const map = task.acceptanceMap;
  return taskCriteria(task).map(({ id, text }) => {
    const req = map?.criteria[id];
    const decision = reviews.find((r) => r.id === id);
    const judged = judgeCriterion(req, map?.checks ?? {}, runs, decision);
    const next = req?.hint && judged.outcome !== 'passed' && judged.outcome !== 'review' ? req.hint : judged.next;
    const result: CriterionResult = { id, text, ...judged };
    if (next) result.next = next;
    else delete result.next;
    return result;
  });
}
