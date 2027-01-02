// The lines a finished task prints about its test changes. They warn; they never change the result.
import { redactSecrets } from '../../modules/state/index.js';
import type { TestReview, TestReviewExpectation, TestReviewWarning } from './test-review.js';

const MAX_ITEMS = 10;
const MAX_TEXT = 120;
const REFUSED_FROM = 'Will be refused from 4.0.0.';
const PLEASE_CHECK = 'Expected value changed, please check';

// A long value is cut so that one test line cannot flood the terminal. It is masked before the cut,
// so the cut cannot leave half of a secret on the screen.
function short(text: string): string {
  const masked = redactSecrets(text);
  return masked.length > MAX_TEXT ? `${masked.slice(0, MAX_TEXT)}...` : masked;
}

function placeOf(path: string, line?: number): string {
  return line === undefined ? path : `${path} line ${line}`;
}

function valueOf(text: string | null): string {
  return text === null ? 'nothing' : `'${short(text)}'`;
}

function warningLine(w: TestReviewWarning): string {
  return `${placeOf(w.path, w.line)}: ${w.detail}`;
}

function expectationLine(e: TestReviewExpectation): string {
  return `${placeOf(e.path, e.line)}: was ${valueOf(e.before)}, now ${valueOf(e.after)}`;
}

/**
 * Warnings first, then the changed values a person must check. At most ten findings are shown;
 * the refusal notice, for warnings no guard refused, and the check header always print.
 */
export function testReviewLines(review: TestReview, taskId: string): string[] {
  const warnings = review.warnings.map(warningLine);
  const checks = review.expectations.filter((e) => e.review).map(expectationLine);
  const shownWarnings = warnings.slice(0, MAX_ITEMS);
  const shownChecks = checks.slice(0, MAX_ITEMS - shownWarnings.length);
  const rest = warnings.length + checks.length - shownWarnings.length - shownChecks.length;
  const lines = [...shownWarnings];
  if (review.warnings.some((w) => !w.overridden)) lines.push(REFUSED_FROM);
  if (shownChecks.length > 0) lines.push(PLEASE_CHECK, ...shownChecks);
  if (rest > 0) lines.push(`and ${rest} more: nativ evidence ${taskId}`);
  return lines.map((line) => redactSecrets(line));
}
