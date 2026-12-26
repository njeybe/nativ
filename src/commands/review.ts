import path from 'node:path';
import pc from 'picocolors';
import { resolveMainRoot } from '../core/root-resolver.js';
import { refuseHeadless } from '../core/human-gate.js';
import { resolvePerson } from '../core/identity.js';
import { buildHotspotReport, reviewProposals, readDigest } from '../modules/app/index.js';
import { renderHotspots } from './scorecard-render.js';
import { autoReviewEnabled, runAutoReview, runReviews, type ReviewOutcome } from '../core/review/review-run.js';
import { queueOwnsLoop } from '../modules/execution/index.js';
import { undoDigestEntry } from '../core/review/undo.js';
import { markSeen, type DigestEntry } from '../core/review-digest.js';

function root(dir?: string): string {
  return resolveMainRoot(path.resolve(dir || process.cwd()));
}

function fail(message: string): void {
  console.error(pc.red(`✖ ${message}`));
  process.exitCode = 1;
}

const SKIP_WORDS: Record<string, string> = {
  H1: 'already reviewed',
  H7: 'already carries a patch, so no review is needed',
  H8: 'not classified yet, so it waits',
};

/** Skips print in plain words; the rule codes stay in the JSON output. */
export function outcomeLine(o: ReviewOutcome): string {
  const reason = o.reason ? SKIP_WORDS[o.reason] ?? o.reason : '';
  const why = reason ? ` - ${reason}` : '';
  const note = o.note ? ` (${o.note})` : '';
  return `  ${o.result.padEnd(9)} ${o.kind} ${o.ref}${why}${note}`;
}

/** The wait gave up: say the run was skipped, and which records still wait. */
function printBusy(waiting: { kind: string; ref: string }[]): void {
  console.log(pc.yellow('  Skipped: another review is still running.'));
  if (!waiting.length) {
    console.log(pc.dim('  Nothing to review.'));
    return;
  }
  console.log('  Still waiting for review:');
  for (const w of waiting) console.log(`    ${w.kind} ${w.ref}`);
}

export interface ReviewCliOptions { kind?: string; max?: string; dryRun?: boolean; json?: boolean }

/** Runs agent reviews of pending proposals; the verdict comes only from the reviewer. */
export async function runReview(ids: string[], dir?: string, options: ReviewCliOptions = {}) {
  const log = (m: string) => console.error(pc.dim(`  ${m}`));
  let busy: { kind: string; ref: string }[] | undefined;
  const run: Parameters<typeof reviewProposals<ReviewOutcome>>[1] = (r, o) => runReviews(r, {
    ...o, deps: { ...o.deps, onBusy: (waiting) => { busy = waiting; } },
  });
  const res = await reviewProposals({
    root: root(dir), ids, kind: options.kind, max: options.max, dryRun: options.dryRun, log,
  }, run);
  if (!res.ok) {
    fail(res.reason);
    return;
  }
  const outcomes = res.outcomes;
  if (options.json) {
    console.log(JSON.stringify(outcomes, null, 2));
    return;
  }
  if (busy) {
    printBusy(busy);
    return;
  }
  if (!outcomes.length) console.log(pc.dim('  Nothing to review.'));
  for (const o of outcomes) console.log(outcomeLine(o));
  if (outcomes.length && !options.dryRun) printTopHotspots(root(dir));
}

const TOP_HOTSPOTS = 3;

/** The worst three hotspots, so the owner sees where review keeps landing. A failure is a note only. */
function printTopHotspots(projectRoot: string): void {
  try {
    const result = buildHotspotReport(projectRoot, { now: new Date() });
    if ('error' in result) throw new Error(result.error);
    console.log(`\n${renderHotspots(result.report, TOP_HOTSPOTS)}`);
  } catch (err) {
    console.log(pc.dim(`  Hotspots not shown: ${(err as Error).message}`));
  }
}

/**
 * `nativ review --auto`: the background run a hooked proposal starts, as Studio does on its own. It prints
 * nothing, and stays out when review.auto is false or the queue runs the loop (the queue reviews itself).
 */
export async function runReviewAuto(dir?: string): Promise<void> {
  const r = root(dir);
  if (!autoReviewEnabled(r) || queueOwnsLoop(r)) return;
  await runAutoReview(r);
}

function entryLine(e: DigestEntry): string {
  const mark = e.seenAt ? ' ' : '*';
  return `${mark} ${e.id}  ${e.kind.padEnd(11)} ${e.decision.padEnd(8)} ${e.summary}`;
}

export interface DigestCliOptions { unread?: boolean; kind?: string; json?: boolean }

export function runDigestList(dir?: string, options: DigestCliOptions = {}) {
  const res = readDigest(root(dir), { unread: options.unread, kind: options.kind });
  if (!res.ok) {
    fail(res.reason);
    return;
  }
  if (options.json) {
    console.log(JSON.stringify({ entries: res.entries, unread: res.unread }, null, 2));
    return;
  }
  if (!res.entries.length) console.log(pc.dim('  The digest is empty.'));
  for (const e of res.entries) console.log(entryLine(e));
  console.log(pc.dim(`  ${res.unread} unread`));
}

export function runDigestSeen(ids: string[], dir?: string, options: { all?: boolean } = {}) {
  if (refuseHeadless('nativ digest seen')) return;
  if (!options.all && !ids.length) {
    fail('Give entry ids or --all.');
    return;
  }
  const r = root(dir);
  const res = markSeen(r, options.all ? 'all' : ids, resolvePerson(r));
  if (!res.ok) {
    fail(res.error);
    return;
  }
  console.log(`  Marked ${res.value} entries as seen.`);
}

export function runDigestUndo(id: string, dir?: string) {
  if (refuseHeadless('nativ digest undo')) return;
  const r = root(dir);
  const res = undoDigestEntry(r, id, resolvePerson(r));
  if (!res.ok) {
    fail(res.error);
    return;
  }
  console.log(`  Undid ${res.value.kind} ${res.value.ref}.`);
}
