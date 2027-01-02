// Counts the tests the passing check ran and compares the count with the same check at the start commit.
import path from 'node:path';
import { recognisedTestLanguage, type MasterPlanTask } from '../../modules/state/index.js';
import { taskChanges, type ChangedPath } from '../../governor/test-integrity.js';
import type { TestCase } from '../acceptance/reports.js';
import { withStartCopy } from '../acceptance/regression.js';
import { readTestCases, runTests } from './refactor-tests.js';
import { isRunnerConfig } from './test-runner-config.js';
import type { TestReview, TestReviewWarning } from './test-review.js';
import type { VerificationResult } from './types.js';

export interface RunCountOptions {
  /** The main checkout, where the task's start commit is recorded. */
  root: string;
  /** The checkout the task was done in. */
  workDir: string;
  task: MasterPlanTask;
  /** The check's passing run; its output is read here, not run again. */
  gate: VerificationResult;
  timeoutMs: number;
  review: TestReview;
}

const NAMED_LIMIT = 5;

/** A test that ran passed or failed; a skipped one did not run. */
function ranOf(cases: TestCase[]): TestCase[] {
  return cases.filter((c) => c.status !== 'skipped');
}

/** A test file, a runner setting, package.json or a file nothing can judge, before or after. */
function isTestChange(change: ChangedPath, review: TestReview): boolean {
  const unjudged = review.notChecked.map((entry) => entry.path);
  return [change.from, change.to].some((file) => recognisedTestLanguage(file) !== null
    || isRunnerConfig(file)
    || path.posix.basename(file) === 'package.json'
    || unjudged.includes(file));
}

function hasTestChange(o: RunCountOptions): boolean {
  return taskChanges(o.workDir, o.task.id).files.some((change) => isTestChange(change, o.review));
}

type StartCases = { cases: TestCase[] } | { why: string };

/** The check's test cases at the start commit, or the plain reason they cannot be read. */
async function casesAtStart(o: RunCountOptions): Promise<StartCases> {
  const copy = await withStartCopy(
    { cwd: o.workDir, configDir: o.root, taskId: o.task.id, files: [] },
    (start) => runTests(o.gate.command, start.dir, o.timeoutMs, start.env),
  );
  if (!copy.ok) return { why: copy.reason };
  const { result, cases } = copy.value;
  if (result.cause === 'timeout') return { why: 'the check timed out at the start commit' };
  if (!result.success) return { why: 'the check fails at the start commit' };
  if (!cases) return { why: 'the check printed no readable test report at the start commit' };
  return { cases };
}

function fewerDetail(now: number, before: number, gone: string[]): string {
  const counts = `fewer tests ran: ${now} now, ${before} at the start of the task`;
  if (gone.length === 0) return counts;
  const more = gone.length > NAMED_LIMIT ? ` and ${gone.length - NAMED_LIMIT} more` : '';
  return `${counts}; no longer run: ${gone.slice(0, NAMED_LIMIT).join(', ')}${more}`;
}

/** A warning when the check runs fewer tests than it did at the start commit; null otherwise. */
function fewerRun(command: string, before: TestCase[], now: TestCase[]): TestReviewWarning | null {
  const ranBefore = ranOf(before);
  const ranNow = ranOf(now);
  if (ranNow.length >= ranBefore.length) return null;
  const nowNames = new Set(ranNow.map((c) => c.name));
  const gone = [...new Set(ranBefore.map((c) => c.name))].filter((name) => !nowNames.has(name));
  const detail = fewerDetail(ranNow.length, ranBefore.length, gone);
  return { path: command, kind: 'fewer_run', detail };
}

/** Records why the count was not compared on the review; every other entry stays as it was. */
function notCompared(review: TestReview, why: string): TestReview {
  return { ...review, runCountNote: why };
}

/**
 * Adds a fewer-tests warning, or the reason the count was not compared, to the task's test review.
 * The start commit runs only when the report is readable and the task changed what decides the tests.
 * An error keeps the review as it was, and is the reason the count was not compared.
 */
export async function compareRunCount(o: RunCountOptions): Promise<TestReview> {
  try {
    return await compareCount(o);
  } catch (err) {
    const why = err instanceof Error ? err.message : String(err);
    return { ...o.review, runCountNote: why };
  }
}

async function compareCount(o: RunCountOptions): Promise<TestReview> {
  const { review, task, gate } = o;
  if (review.skippedReason || task.refactor || gate.skipped) return review;
  if (!hasTestChange(o)) return review;
  if ((task.retiresTests ?? []).length > 0) return notCompared(review, 'the task retires tests on purpose');
  const now = readTestCases(gate.stdout);
  if (!now) return notCompared(review, 'the check printed no readable test report');
  const start = await casesAtStart(o);
  if ('why' in start) return notCompared(review, start.why);
  const warning = fewerRun(gate.command, start.cases, now);
  return warning ? { ...review, warnings: [...review.warnings, warning] } : review;
}
