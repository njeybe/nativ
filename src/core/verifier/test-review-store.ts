// The record of each completed task's test changes. A task keeps only its newest record.
import fs from 'node:fs';
import {
  redactSecrets, resolveState, statePath, withFileLockSync, writeJsonAtomicSync,
} from '../../modules/state/index.js';
import type {
  TestReview, TestReviewExpectation, TestReviewNotChecked, TestReviewWarning,
} from './test-review.js';

/** What a later read shows of one completed task, with the entries past the kept fifty counted. */
export interface TestReviewRecord {
  taskId: string;
  at: string; // when the task was completed
  baselineRef: string | null;
  warnings: TestReviewWarning[];
  expectations: TestReviewExpectation[];
  notChecked: TestReviewNotChecked[];
  runCountNote?: string;
  skippedReason?: string;
  more: { warnings: number; expectations: number; notChecked: number };
}

const FILE_VERSION = 1;
const KEEP_PER_LIST = 50;

export function testReviewsPath(root: string): string {
  return statePath(resolveState(root), 'testReviews');
}

// A damaged file throws instead of reading as empty, so the next write cannot drop other records.
function readRecords(file: string): TestReviewRecord[] {
  if (!fs.existsSync(file)) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (err) {
    const why = (err as Error).message;
    throw new Error(`${file} is not valid JSON (${why}); fix or delete it, then retry.`);
  }
  const reviews = (parsed as { reviews?: unknown } | null)?.reviews;
  if (!Array.isArray(reviews)) {
    throw new Error(`${file} has no reviews list; fix or delete it, then retry.`);
  }
  return reviews as TestReviewRecord[];
}

export function loadTestReviews(root: string): TestReviewRecord[] {
  return readRecords(testReviewsPath(root));
}

// The first entries of a list, and how many were left out.
function keepFirst<T>(items: T[]): { kept: T[]; more: number } {
  return { kept: items.slice(0, KEEP_PER_LIST), more: Math.max(0, items.length - KEEP_PER_LIST) };
}

function redactNullable(text: string | null): string | null {
  return text === null ? null : redactSecrets(text);
}

function warningOf(w: TestReviewWarning): TestReviewWarning {
  return { ...w, path: redactSecrets(w.path), detail: redactSecrets(w.detail) };
}

function expectationOf(e: TestReviewExpectation): TestReviewExpectation {
  const before = redactNullable(e.before);
  const after = redactNullable(e.after);
  return { ...e, path: redactSecrets(e.path), before, after };
}

function notCheckedOf(n: TestReviewNotChecked): TestReviewNotChecked {
  return { ...n, path: redactSecrets(n.path), reason: redactSecrets(n.reason) };
}

/** The record as stored: every text redacted, each list cut to its first fifty entries. */
function recordOf(taskId: string, at: string, review: TestReview): TestReviewRecord {
  const warnings = keepFirst(review.warnings);
  const expectations = keepFirst(review.expectations);
  const notChecked = keepFirst(review.notChecked);
  const record: TestReviewRecord = {
    taskId,
    at,
    baselineRef: review.baselineRef,
    warnings: warnings.kept.map(warningOf),
    expectations: expectations.kept.map(expectationOf),
    notChecked: notChecked.kept.map(notCheckedOf),
    more: { warnings: warnings.more, expectations: expectations.more, notChecked: notChecked.more },
  };
  if (review.runCountNote) record.runCountNote = redactSecrets(review.runCountNote);
  if (review.skippedReason) record.skippedReason = redactSecrets(review.skippedReason);
  return record;
}

/** Stores the task's record, replacing its older one. Throws when the file cannot be saved. */
export function saveTestReview(root: string, taskId: string, review: TestReview, at: string): void {
  const file = testReviewsPath(root);
  const record = recordOf(taskId, at, review);
  withFileLockSync(file, () => {
    const others = readRecords(file).filter((r) => r.taskId !== taskId);
    writeJsonAtomicSync(file, { v: FILE_VERSION, reviews: [...others, record] });
  });
}
