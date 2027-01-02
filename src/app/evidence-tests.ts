// What a completed task did to its tests, for the evidence pack. evidence.ts imports these helpers;
// the Markdown helpers live here too, so the two files do not import each other.
import path from 'node:path';
import {
  loadTestReviews, type TestReviewExpectation, type TestReviewRecord,
} from '../modules/gate/index.js';
import { refused, type Refused } from './task-shared.js';

export const code = (s: string) => `\`${s.replace(/`/g, "'")}\``;
export const cell = (s: string) => s.replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');

export const MAX_LISTED_FILES = 15;

export function fileList(files: string[]): string {
  const shown = files.slice(0, MAX_LISTED_FILES).map(code).join(', ');
  return files.length > MAX_LISTED_FILES ? `${shown} and ${files.length - MAX_LISTED_FILES} more` : shown;
}

const NO_RECORD = '**Tests**: No record of test changes.';
const CLEAN = '**Tests**: No test was weakened.';
const CHECK_HEADING = '**Please check** these expected values, before and after:';
const REVIEW_WHY = 'Expected value changed, please check';
const MAX_VALUE = 120;

export interface TestRiskRow {
  level: 'high' | 'medium';
  /** The file and line as Markdown, such as `tests/a.js` line 2. */
  place: string;
  why: string;
}

/** The stored test records, or a refusal when the record file cannot be read. */
export function testRecordsOf(root: string): TestReviewRecord[] | Refused {
  try {
    return loadTestReviews(root);
  } catch (err) {
    return refused('bad_test_reviews', (err as Error).message);
  }
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

// The file in code and its line in words, such as `tests/a.js` line 2.
function placeOf(file: string, line?: number): string {
  return line === undefined ? code(file) : `${code(file)} line ${line}`;
}

// A long changed line is cut so that one table cell stays readable.
function shortValue(text: string): string {
  return text.length > MAX_VALUE ? `${text.slice(0, MAX_VALUE)}...` : text;
}

function valueCell(text: string | null): string {
  if (text === null) return '-';
  if (text.trim() === '') return '(blank line)';
  return cell(code(shortValue(text)));
}

/** The files grouped by extension, in the order each extension first appears. */
function byExtension(files: string[]): string {
  const groups = new Map<string, string[]>();
  for (const file of files) {
    const ext = path.posix.extname(file);
    groups.set(ext, [...(groups.get(ext) ?? []), file]);
  }
  const parts = [...groups].map(([ext, list]) => {
    const label = ext ? code(ext) : 'no extension';
    return `${label} (${list.length}): ${fileList(list)}`;
  });
  return parts.join('; ');
}

/** Nothing weakened, nothing to check and everything judged: only the changed values are counted. */
function isClean(r: TestReviewRecord): boolean {
  const unlisted = r.more.warnings + r.more.expectations + r.more.notChecked;
  return unlisted === 0 && r.warnings.length === 0 && r.notChecked.length === 0
    && !r.skippedReason && r.expectations.every((e) => !e.review);
}

function weakenedLines(r: TestReviewRecord): string[] {
  const lines = r.warnings.map((w) => `- Weakened: ${placeOf(w.path, w.line)}: ${w.detail}`);
  const unlisted = plural(r.more.warnings, 'more weakened test is', 'more weakened tests are');
  if (r.more.warnings) lines.push(`- ${unlisted} not listed.`);
  return lines;
}

function checkLines(review: TestReviewExpectation[]): string[] {
  const rows = review.map((e) => {
    const file = cell(placeOf(e.path, e.line));
    return `| ${file} | ${valueCell(e.before)} | ${valueCell(e.after)} |`;
  });
  return [CHECK_HEADING, '', '| File | Before | After |', '| :--- | :--- | :--- |', ...rows];
}

/** The changed values the plan names, and the ones past the stored list. */
function otherLines(r: TestReviewRecord): string[] {
  const others = r.expectations.filter((e) => !e.review).length;
  const lines: string[] = [];
  if (others) {
    const count = plural(others, 'other expected value', 'other expected values');
    lines.push(`- ${count} changed as planned; the plan names those tests.`);
  }
  if (r.more.expectations) {
    const unlisted = plural(
      r.more.expectations, 'more changed expected value is', 'more changed expected values are',
    );
    lines.push(`- ${unlisted} not listed.`);
  }
  return lines;
}

/** Why the test count was not compared; the evidence shows it, the terminal does not. */
function runCountLines(r: TestReviewRecord): string[] {
  return r.runCountNote ? [`- Number of tests: not compared, because ${r.runCountNote}.`] : [];
}

function notCheckedLines(r: TestReviewRecord): string[] {
  const lines: string[] = [];
  if (r.skippedReason) lines.push(`- Test integrity not checked: ${r.skippedReason}`);
  if (r.notChecked.length) {
    const files = r.notChecked.map((n) => n.path);
    const count = plural(files.length, 'file', 'files');
    lines.push(`- Test integrity not checked for ${count}: ${byExtension(files)}.`);
  }
  if (r.more.notChecked) {
    lines.push(`- ${plural(r.more.notChecked, 'more file is', 'more files are')} not listed.`);
  }
  return lines;
}

/** Blocks separated by one blank line; an empty block is left out. */
function joinBlocks(blocks: string[][]): string[] {
  return blocks.filter((b) => b.length > 0).flatMap((b, i) => (i === 0 ? b : ['', ...b]));
}

/** The Tests block of a completed task: one line when everything was judged and nothing was found. */
export function testsLines(record: TestReviewRecord | undefined): string[] {
  if (!record) return [NO_RECORD];
  const others = [...otherLines(record), ...runCountLines(record)];
  if (isClean(record)) return others.length ? [CLEAN, '', ...others] : [CLEAN];
  const review = record.expectations.filter((e) => e.review);
  const checks = review.length ? checkLines(review) : [];
  const blocks = [weakenedLines(record), checks, [...others, ...notCheckedLines(record)]];
  return ['**Tests**', '', ...joinBlocks(blocks)];
}

function riskRowsOf(r: TestReviewRecord): TestRiskRow[] {
  const weakenedRows = r.warnings.map((w): TestRiskRow => ({
    level: 'high', place: placeOf(w.path, w.line), why: `Weakened: ${w.detail}`,
  }));
  const checkRows = r.expectations.filter((e) => e.review).map((e): TestRiskRow => ({
    level: 'medium', place: placeOf(e.path, e.line), why: REVIEW_WHY,
  }));
  return [...weakenedRows, ...checkRows];
}

/** The top list's rows: weakened tests (high) and values to check (medium) of completed tasks. */
export function testRiskRowsOf(tasks: Array<{ status: string; tests?: TestReviewRecord }>): TestRiskRow[] {
  return tasks.flatMap((t) => (t.status === 'completed' && t.tests ? riskRowsOf(t.tests) : []));
}
