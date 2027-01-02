import fs from 'node:fs';
import path from 'node:path';
import {
  hasTestName, inTestFolder, isRecognisedTest, languageOf, loadShippedLanguages, matchesTarget,
  normalizeSlashes, recognisedTestLanguage, type LanguageDefinition, type MasterPlanTask,
} from '../../modules/state/index.js';
import {
  integrityOffReason, taskChanges, textAtBaseline, TestIntegrityGuard, type ChangedPath,
  type TestIntegrityFinding, type TestIntegrityRule,
} from '../../governor/test-integrity.js';
import {
  compareTests, statementsWith, takeOne, tally, unpaired, type Weakening,
} from './test-compare.js';
import {
  compareRunnerConfig, holdsWideningSetting, isRunnerConfig, isSnapshotFile, type RunnerWeakening,
} from './test-runner-config.js';

/** What a person reads: a test deleted, weakened or lost, or a runner setting that runs less. */
export type TestReviewKind = 'deleted' | Weakening['kind'] | RunnerWeakening['kind'] | 'fewer_run';

export interface TestReviewWarning {
  path: string;
  kind: TestReviewKind;
  detail: string;
  line?: number;
  /** The guard refused this change and a person overrode it with --no-verify. */
  overridden?: boolean;
}

/** What the caller asks of one review; set `keepRefused` when a person overrode the guard. */
export interface ReviewOptions {
  keepRefused?: boolean;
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
  /** Why the test count was not compared. It is a reason, not a file, so it stays out of notChecked. */
  runCountNote?: string;
  skippedReason?: string;
}

/** The task fields the review reads: what the plan names, what it fixes and which tests it retires. */
export type ReviewTask = Pick<
  MasterPlanTask,
  | 'id' | 'title' | 'description' | 'targetFiles' | 'notes' | 'changeKind' | 'fixes'
  | 'acceptanceCriteria' | 'retiresTests'
>;

/** The counted kinds that a removal lowers: test cases or assertions. */
type RemovedField = 'cases' | 'assertions';
const REMOVED_FIELD: Partial<Record<Weakening['kind'], RemovedField>> = {
  cases_removed: 'cases',
  assertions_removed: 'assertions',
};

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

/** Reads a task's test changes. The integrity guard refuses; this review only reports. */
export function reviewTests(
  targetDir: string,
  workDir: string,
  task: ReviewTask,
  { keepRefused = false }: ReviewOptions = {},
): TestReview {
  const off = integrityOffReason(targetDir);
  if (off) return skippedReview(null, off);
  const changes = taskChanges(workDir, task.id);
  if (changes.skippedReason) return skippedReview(changes.baseline, changes.skippedReason);

  const scope: Scope = {
    workDir,
    baseline: changes.baseline,
    task,
    warnings: [],
    expectations: [],
    notChecked: [],
    pairs: [],
  };
  try {
    for (const change of changes.files) reviewChange(scope, change);
    compareAll(scope);
    const { findings } = TestIntegrityGuard.evaluate(workDir, task.id);
    return reviewOf(scope, findings, keepRefused);
  } catch (err) {
    // Not filtered: the error may have come from the integrity guard that does the filtering.
    const why = err instanceof Error ? err.message : String(err);
    return { ...reviewOf(scope, [], false), skippedReason: why };
  }
}

/** The `path|kind` key that a warning and a refusal share. */
function keyOf(path: string, kind: TestReviewKind): string {
  return `${path}|${kind}`;
}

/** The warnings a person reads: a refused one is left out, unless an override keeps it, marked. */
function reviewOf(scope: Scope, refusals: TestIntegrityFinding[], keepRefused: boolean): TestReview {
  const refused = refusedKeys(refusals);
  const warnings = keepRefused
    ? [
      ...scope.warnings.map((w) => overriddenWarning(w, refused)),
      ...unnamedRefusals(refusals, scope.warnings),
    ]
    : scope.warnings.filter((w) => !refused.has(keyOf(w.path, w.kind)));
  return {
    baselineRef: scope.baseline,
    warnings,
    expectations: scope.expectations,
    notChecked: scope.notChecked,
  };
}

/** A warning the guard refused, kept and marked; any other warning is returned as it is. */
function overriddenWarning(w: TestReviewWarning, refused: Set<string>): TestReviewWarning {
  if (!refused.has(keyOf(w.path, w.kind))) return w;
  return { ...w, detail: overriddenDetail(w.detail), overridden: true };
}

/** A refusal that no warning names is kept with the guard's detail; one with no kind runs fewer. */
function unnamedRefusals(
  refusals: TestIntegrityFinding[],
  warnings: TestReviewWarning[],
): TestReviewWarning[] {
  const named = new Set(warnings.map((w) => keyOf(w.path, w.kind)));
  return refusals.flatMap((f): TestReviewWarning[] => {
    const kind = REFUSED_KIND[f.rule];
    if (kind && named.has(keyOf(f.path, kind))) return [];
    const detail = overriddenDetail(f.detail);
    return [{ path: f.path, kind: kind ?? 'runs_fewer', detail, overridden: true }];
  });
}

/** The detail with the override said after it, as one sentence. */
function overriddenDetail(detail: string): string {
  return `${detail.replace(/\.$/, '')}; the refusal was overridden with --no-verify.`;
}

function skippedReview(baselineRef: string | null, skippedReason: string): TestReview {
  return { baselineRef, warnings: [], expectations: [], notChecked: [], skippedReason };
}

function normalizeEntry(entry: string): string {
  return normalizeSlashes(entry).replace(/^\.\//, '');
}

/** The test files the task retires, written the way the changed paths are. */
function retiredPaths(task: ReviewTask): Set<string> {
  return new Set((task.retiresTests ?? []).map(normalizeEntry));
}

/** The `path|kind` keys of the refusals that have a warning kind. */
function refusedKeys(refusals: TestIntegrityFinding[]): Set<string> {
  return new Set(refusals.flatMap((f) => {
    const kind = REFUSED_KIND[f.rule];
    return kind ? [keyOf(f.path, kind)] : [];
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
  const retired = retiredPaths(scope.task).has(file);
  if (!retired && isSnapshotNotTest(file)) return reviewDeletedSnapshot(scope, file);
  if (!retired && isRunnerConfig(file)) return reviewDeletedRunner(scope, file);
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
  if (notJudged(file)) scope.notChecked.push({ path: file, reason: NOT_CHECKED });
}

function reviewDeletedSnapshot(scope: Scope, file: string): void {
  const before = readBefore(scope, file);
  const change = before === null ? null : firstChange(before, null);
  if (change) scope.expectations.push({ path: file, ...change, review: reviewWanted(scope, file) });
}

/** Only a deleted settings file that selected tests matters: without it, other tests run instead. */
function reviewDeletedRunner(scope: Scope, file: string): void {
  const before = readBefore(scope, file);
  if (before === null || !holdsWideningSetting(file, before)) return;
  scope.warnings.push({
    path: file,
    kind: 'runs_fewer',
    detail: `Runner settings file '${file}' was deleted; without it other tests are selected.`,
  });
}

/** A new file gives nothing to weaken; a new test nothing can read, or a settings file, is named. */
function reviewAdded(scope: Scope, file: string): void {
  if (isRunnerConfig(file)) return reviewNewRunner(scope, file);
  const language = recognisedTestLanguage(file);
  if (language) {
    scope.pairs.push({ path: file, language, before: null, after: readNow(scope, file) });
  } else if (notJudged(file)) {
    scope.notChecked.push({ path: file, reason: NOT_CHECKED });
  }
}

function reviewEdited(scope: Scope, from: string, to: string): void {
  if (isSnapshotNotTest(to)) return reviewSnapshot(scope, from, to);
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
  addRunnerFindings(scope, to, before, after);
}

/** A new settings file is read against an empty text; a new package.json is not compared. */
function reviewNewRunner(scope: Scope, file: string): void {
  if (path.posix.basename(file) === 'package.json') return;
  const after = readNow(scope, file);
  if (after !== null) addRunnerFindings(scope, file, '', after);
}

function addRunnerFindings(scope: Scope, file: string, before: string, after: string): void {
  for (const finding of compareRunnerConfig(file, before, after)) {
    scope.warnings.push({ path: file, ...finding });
  }
}

/** A statement moved to another changed test file is not lost; each new one counts once. */
function compareAll(scope: Scope): void {
  const countPools = {
    cases: addedPool(scope.pairs, 'cases'),
    assertions: addedPool(scope.pairs, 'assertions'),
  };
  const expectationPool = addedPool(scope.pairs, 'assertions');
  for (const pair of scope.pairs) {
    if (pair.before === null || pair.after === null) continue;
    const result = compareTests(pair.before, pair.after, pair.language);
    for (const weakening of result.weakened) {
      const field = REMOVED_FIELD[weakening.kind];
      if (!field) {
        scope.warnings.push({ path: pair.path, ...weakening });
        continue;
      }
      const pool = countPools[field];
      const { rest, moved } = lostStatements(pair.before, pair.after, pair.language, field, pool);
      if (rest === 0) continue;
      const note = moved > 0 ? ` (${moved} moved to another test file)` : '';
      scope.warnings.push({ path: pair.path, ...weakening, detail: `${weakening.detail}${note}` });
    }
    for (const change of result.expectations) {
      if (change.after === null && change.before !== null && takeOne(expectationPool, change.before)) {
        continue;
      }
      scope.expectations.push({ path: pair.path, ...change, review: reviewWanted(scope, pair.path) });
    }
  }
}

/** The statements of one kind that the task added to the changed test files, each counted once. */
function addedPool(pairs: Pair[], field: RemovedField): Map<string, number> {
  return tally(pairs.flatMap((pair) => {
    if (pair.after === null) return [];
    const was = pair.before === null ? [] : statementsWith(pair.before, pair.language, field);
    return unpaired(statementsWith(pair.after, pair.language, field), was);
  }));
}

/** The statements of one kind that the file lost; `rest` are those the task did not move elsewhere. */
function lostStatements(
  before: string,
  after: string,
  language: LanguageDefinition,
  field: RemovedField,
  added: Map<string, number>,
): { rest: number; moved: number } {
  const gone = unpaired(statementsWith(before, language, field), statementsWith(after, language, field));
  const rest = gone.filter((statement) => !takeOne(added, statement)).length;
  return { rest, moved: gone.length - rest };
}

/** A test-looking file that no language reads, and that is not a snapshot, runner setting or data. */
function notJudged(file: string): boolean {
  if (!inTestFolder(file) && !hasTestName(file)) return false;
  if (languageOf(file, loadShippedLanguages())) return false;
  return !PLAIN_DATA.test(file) && !isSnapshotNotTest(file) && !isRunnerConfig(file);
}

/** A snapshot folder holds tests too: a file its own name marks as a test is not a stored value. */
function isSnapshotNotTest(file: string): boolean {
  return isSnapshotFile(file) && !namedAsTest(file);
}

/** A test by its own name or its language's test pattern; a picture or data file is never one. */
function namedAsTest(file: string): boolean {
  if (PLAIN_DATA.test(file)) return false;
  if (hasTestName(file)) return true;
  const language = languageOf(file, loadShippedLanguages());
  const name = path.posix.basename(file);
  return (language?.warnTests?.files ?? []).some((pattern) => new RegExp(pattern).test(name));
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
