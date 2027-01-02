import fs from 'node:fs';
import path from 'node:path';
import {
  hasTestName, inTestFolder, isRecognisedTest, languageOf, loadShippedLanguages, matchesTarget,
  normalizeSlashes, recognisedTestLanguage, sourceViews, type LanguageDefinition, type MasterPlanTask,
} from '../../modules/state/index.js';
import {
  integrityOffReason, taskChanges, textAtBaseline, TestIntegrityGuard, type ChangedPath,
  type TestIntegrityRule,
} from '../../governor/test-integrity.js';
import { compareTests, type Weakening } from './test-compare.js';
import {
  compareRunnerConfig, isRunnerConfig, isSnapshotFile, type RunnerWeakening,
} from './test-runner-config.js';

/** What a person reads: a test deleted, a test weakened, or a runner setting that runs less. */
export type TestReviewKind = 'deleted' | Weakening['kind'] | RunnerWeakening['kind'];

export interface TestReviewWarning {
  path: string;
  kind: TestReviewKind;
  detail: string;
  line?: number;
}

/** An expected value that changed. `review` is true when a person must check it. */
export interface TestReviewExpectation {
  path: string;
  before: string | null;
  after: string | null;
  line?: number;
  review: boolean;
}

/** A changed file that nothing could judge, with the reason. */
export interface TestReviewNotChecked {
  path: string;
  reason: string;
}

export interface TestReview {
  /** Commit the changes were measured from; null when the review was skipped before that. */
  baselineRef: string | null;
  warnings: TestReviewWarning[];
  expectations: TestReviewExpectation[];
  notChecked: TestReviewNotChecked[];
  skippedReason?: string;
}

/** The task fields the review reads: what the plan names, what it fixes and which tests it retires. */
export type ReviewTask = Pick<
  MasterPlanTask,
  | 'id' | 'title' | 'description' | 'targetFiles' | 'notes' | 'changeKind' | 'fixes'
  | 'acceptanceCriteria' | 'retiresTests'
>;

interface Counts {
  cases: number;
  assertions: number;
}

/** One recognised test file before and after the task; null where the file did not exist. */
interface Pair {
  path: string;
  language: LanguageDefinition;
  before: string | null;
  after: string | null;
}

interface Scope {
  workDir: string;
  baseline: string | null;
  task: ReviewTask;
  retired: Set<string>;
  warnings: TestReviewWarning[];
  expectations: TestReviewExpectation[];
  notChecked: TestReviewNotChecked[];
  pairs: Pair[];
}

const NOT_CHECKED = 'no language reads this kind of file, so test integrity is not checked';
const PLAIN_DATA = /\.(?:json|yaml|yml|toml|md|txt|csv|xml|html|css|png|jpg|svg|lock)$/i;

// The integrity guard's refusals, by the kind of warning that repeats them.
const REFUSED_KIND: Partial<Record<TestIntegrityRule, TestReviewKind>> = {
  TEST_SUITE_DELETED: 'deleted',
  TEST_ASSERTIONS_REMOVED: 'assertions_removed',
  TEST_CASES_REMOVED: 'cases_removed',
  TESTS_SKIPPED: 'skipped',
  TESTS_FOCUSED: 'focused',
};

/**
 * Reads what the task changed to its tests. Nothing is refused here: the integrity guard does
 * that. A warning the guard already refuses is not repeated.
 */
export function reviewTests(targetDir: string, workDir: string, task: ReviewTask): TestReview {
  const off = integrityOffReason(targetDir);
  if (off) return skippedReview(null, off);
  const changes = taskChanges(workDir, task.id);
  if (changes.skippedReason) return skippedReview(changes.baseline, changes.skippedReason);

  const scope: Scope = {
    workDir,
    baseline: changes.baseline,
    task,
    retired: new Set((task.retiresTests ?? []).map(normalizeEntry)),
    warnings: [],
    expectations: [],
    notChecked: [],
    pairs: [],
  };
  for (const change of changes.files) reviewChange(scope, change);
  compareAll(scope);
  const refused = refusedKeys(workDir, task.id);
  return {
    baselineRef: changes.baseline,
    warnings: scope.warnings.filter((w) => !refused.has(`${w.path}|${w.kind}`)),
    expectations: scope.expectations,
    notChecked: scope.notChecked,
  };
}

function skippedReview(baselineRef: string | null, skippedReason: string): TestReview {
  return { baselineRef, warnings: [], expectations: [], notChecked: [], skippedReason };
}

function normalizeEntry(entry: string): string {
  return normalizeSlashes(entry).replace(/^\.\//, '');
}

/** The warning kinds the guard refuses today, as `path|kind` keys. */
function refusedKeys(workDir: string, taskId: string): Set<string> {
  const { findings } = TestIntegrityGuard.evaluate(workDir, taskId);
  return new Set(findings.flatMap((f) => {
    const kind = REFUSED_KIND[f.rule];
    return kind ? [`${f.path}|${kind}`] : [];
  }));
}

function reviewChange(scope: Scope, change: ChangedPath): void {
  const { kind, from, to } = change;
  const movedOut = isRecognisedTest(from) && !isRecognisedTest(to);
  if (kind === 'D' || movedOut) return reviewRemoved(scope, from);
  if (kind === 'A') return reviewAdded(scope, to);
  return reviewEdited(scope, from, to);
}

/** A deleted file, or a test moved out of the tests. Its earlier text still counts in the totals. */
function reviewRemoved(scope: Scope, file: string): void {
  const retired = scope.retired.has(file);
  const language = recognisedTestLanguage(file);
  if (language) {
    scope.pairs.push({ path: file, language, before: readBefore(scope, file), after: null });
    if (!retired) {
      scope.warnings.push({
        path: file,
        kind: 'deleted',
        detail: `Test file '${file}' was deleted or moved out of the tests.`,
      });
    }
    return;
  }
  if (retired) return;
  if (isSnapshotFile(file)) return reviewDeletedSnapshot(scope, file);
  if (notJudged(file)) scope.notChecked.push({ path: file, reason: NOT_CHECKED });
}

function reviewDeletedSnapshot(scope: Scope, file: string): void {
  const before = readBefore(scope, file);
  const change = before === null ? null : firstChange(before, null);
  if (change) scope.expectations.push({ path: file, ...change, review: reviewWanted(scope, file) });
}

/** A new file gives nothing to weaken; only a new test that nothing can read is named. */
function reviewAdded(scope: Scope, file: string): void {
  const language = recognisedTestLanguage(file);
  if (language) {
    scope.pairs.push({ path: file, language, before: null, after: readNow(scope, file) });
  } else if (notJudged(file)) {
    scope.notChecked.push({ path: file, reason: NOT_CHECKED });
  }
}

function reviewEdited(scope: Scope, from: string, to: string): void {
  if (isSnapshotFile(to)) return reviewSnapshot(scope, from, to);
  if (isRunnerConfig(to)) return reviewRunnerSetting(scope, from, to);
  const language = recognisedTestLanguage(to);
  if (language) {
    const before = readBefore(scope, from);
    scope.pairs.push({ path: to, language, before, after: readNow(scope, to) });
  } else if (notJudged(to)) {
    scope.notChecked.push({ path: to, reason: NOT_CHECKED });
  }
}

function reviewSnapshot(scope: Scope, from: string, to: string): void {
  const before = readBefore(scope, from);
  const after = readNow(scope, to);
  if (before === null || after === null) return;
  const change = firstChange(before, after);
  if (change) scope.expectations.push({ path: to, ...change, review: reviewWanted(scope, to) });
}

function reviewRunnerSetting(scope: Scope, from: string, to: string): void {
  const before = readBefore(scope, from);
  const after = readNow(scope, to);
  if (before === null || after === null) return;
  for (const finding of compareRunnerConfig(to, before, after)) {
    scope.warnings.push({ path: to, ...finding });
  }
}

/** Compares each changed test file, then drops the removals that the task moved elsewhere. */
function compareAll(scope: Scope): void {
  const totals = { was: totalsOf(scope.pairs, 'before'), now: totalsOf(scope.pairs, 'after') };
  const afterText = squash(scope.pairs.map((p) => p.after).filter(isText).join('\n'));
  for (const pair of scope.pairs) {
    if (pair.before === null || pair.after === null) continue;
    const result = compareTests(pair.before, pair.after, pair.language);
    for (const weakening of result.weakened) {
      if (removalHolds(weakening.kind, pair.language.id, totals)) {
        scope.warnings.push({ path: pair.path, ...weakening });
      }
    }
    for (const change of result.expectations) {
      // A removed assertion whose text is still in a changed test file was moved, not removed.
      if (change.after === null && change.before !== null && afterText.includes(squash(change.before))) {
        continue;
      }
      scope.expectations.push({ path: pair.path, ...change, review: reviewWanted(scope, pair.path) });
    }
  }
}

function isText(text: string | null): text is string {
  return text !== null;
}

function squash(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

/** Cases or assertions, summed per language over every changed test file, before and after. */
function totalsOf(pairs: Pair[], side: 'before' | 'after'): Map<string, Counts> {
  const totals = new Map<string, Counts>();
  for (const pair of pairs) {
    const text = pair[side];
    if (text === null) continue;
    const counts = countsOf(text, pair.language);
    const sum = totals.get(pair.language.id) ?? { cases: 0, assertions: 0 };
    totals.set(pair.language.id, {
      cases: sum.cases + counts.cases,
      assertions: sum.assertions + counts.assertions,
    });
  }
  return totals;
}

function countsOf(text: string, language: LanguageDefinition): Counts {
  const code = sourceViews(text, language).code;
  return {
    cases: matchCount(code, [...(language.tests?.cases ?? []), ...(language.warnTests?.cases ?? [])]),
    assertions: matchCount(code, [
      ...(language.tests?.assertions ?? []),
      ...(language.warnTests?.assertions ?? []),
    ]),
  };
}

/** Matches of the patterns; two patterns that match at one place count once. */
function matchCount(view: string, patterns: string[]): number {
  const starts = new Set<number>();
  for (const pattern of patterns) {
    for (const match of view.matchAll(new RegExp(pattern, 'gm'))) starts.add(match.index);
  }
  return starts.size;
}

/** A count drop is reported only when the language's total over all changed tests fell too. */
function removalHolds(kind: Weakening['kind'], languageId: string, totals: {
  was: Map<string, Counts>;
  now: Map<string, Counts>;
}): boolean {
  if (kind !== 'cases_removed' && kind !== 'assertions_removed') return true;
  const field = kind === 'cases_removed' ? 'cases' : 'assertions';
  const was = totals.was.get(languageId)?.[field] ?? 0;
  const now = totals.now.get(languageId)?.[field] ?? 0;
  return now < was;
}

/** A test-looking file that no language reads, and that is not a snapshot, runner setting or data. */
function notJudged(file: string): boolean {
  if (!inTestFolder(file) && !hasTestName(file)) return false;
  if (languageOf(file, loadShippedLanguages())) return false;
  return !PLAIN_DATA.test(file) && !isSnapshotFile(file) && !isRunnerConfig(file);
}

/** Changed expected values are for review when the task fixes a bug, or the plan does not name the test. */
function reviewWanted(scope: Scope, file: string): boolean {
  const { task } = scope;
  if (task.changeKind === 'fix' || (task.fixes ?? []).length > 0) return true;
  return !mentionedBy(task, file);
}

function mentionedBy(task: ReviewTask, file: string): boolean {
  if (task.targetFiles.some((entry) => matchesTarget(file, entry))) return true;
  const name = path.posix.basename(file);
  const texts = [task.title, task.description, task.notes ?? '', ...(task.acceptanceCriteria ?? [])];
  return texts.some((text) => text.includes(file) || text.includes(name));
}

interface ChangeSpot {
  before: string | null;
  after: string | null;
  line?: number;
}

/** The first line that differs between two texts; an `after` of null means the file was deleted. */
function firstChange(before: string, after: string | null): ChangeSpot | null {
  const was = before.split(/\r?\n/);
  const now = after === null ? [] : after.split(/\r?\n/);
  const at = Array.from({ length: Math.max(was.length, now.length) }, (_, i) => i)
    .find((i) => was[i] !== now[i]);
  if (at === undefined) return null;
  const line = now[at] === undefined ? {} : { line: at + 1 };
  return { before: was[at] ?? null, after: now[at] ?? null, ...line };
}

function readBefore(scope: Scope, file: string): string | null {
  const text = textAtBaseline(scope.workDir, scope.baseline, file);
  if (text === null) {
    scope.notChecked.push({ path: file, reason: 'the copy from the start of the task could not be read' });
  }
  return text;
}

function readNow(scope: Scope, file: string): string | null {
  try {
    return fs.readFileSync(path.join(scope.workDir, file), 'utf8');
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code ?? 'unknown error';
    scope.notChecked.push({ path: file, reason: `the file could not be read (${code})` });
    return null;
  }
}
