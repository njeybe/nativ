// Business report: what finished, how it was checked, what it cost and what is at risk.
// Pure: it builds the report from a prepared source. Stored files are read in business-report-source.ts.
import { costSlices, type ActivityEvent } from '../modules/insights/index.js';
import { type TaskOutcome } from '../modules/state/index.js';

/** The risk level of a request's current explanation; null when none is saved or the request changed since. */
export type RiskReader = (kind: string, ref: string) => string | null;

/** A task as the report reads it, whether it is live or archived. */
export interface ReportTask {
  id: string;
  milestoneId: string;
  status: string;
  completedAt?: string;
  outcome?: TaskOutcome;
}

export interface ReportResult { taskId: string; text: string; completedAt: string }

export interface ReportQuality {
  finished: number;
  checked: number;
  passed: number;
  failed: number;
  unchecked: number;
  problems: { high: number; medium: number; low: number };
}

export interface ReportCost { usd: number | null; pricedRecords: number; unpricedRecords: number }

export interface ReportRisk { kind: 'blocked' | 'held'; taskId: string | null; text: string }

export interface BusinessReport {
  title: string;
  from: string | null;
  to: string | null;
  results: ReportResult[];
  quality: ReportQuality;
  cost: ReportCost;
  openRisks: ReportRisk[];
  missing: string[];
}

export interface ReportWindow { fromMs: number; toMs: number; from: string; to: string }

/** What the builder reads: the scope, its history, and how to date and rate things. */
export interface ReportSource {
  title: string;
  /** Null for a milestone: all of its attributable work, whatever the date. */
  window: ReportWindow | null;
  /** The work in scope: the milestone's tasks, or every task for a week. */
  tasks: ReportTask[];
  events: ActivityEvent[];
  prunedThrough: string | null;
  dayOf: (at: string) => string;
  riskOf: RiskReader;
  now: Date;
}

type Verdict = Extract<ActivityEvent, { kind: 'verdict' }>;
type Decision = Extract<ActivityEvent, { kind: 'decision' }>;
type Finished = ReportTask & { completedAt: string };
interface LastState { at: string; action: string }
interface HeldRisks { risks: ReportRisk[]; unknown: number }

const STATE_ACTIONS = ['start', 'complete', 'block', 'reclaim'];
const HELD_LABELS: Record<string, string> = {
  'plan-change': 'A plan change',
  lesson: 'A lesson',
  escalation: 'An escalation',
  style: 'A style rule',
  release: 'A release',
  proof: 'A proof check',
  access: 'An access request',
};
const PRUNED_NOTE = 'Older activity records were tidied before this period, so quality and cost may be incomplete';

function inRange(ms: number, window: ReportWindow): boolean {
  return ms >= window.fromMs && ms <= window.toMs;
}

function isFinished(task: ReportTask, window: ReportWindow | null): task is Finished {
  if (task.status !== 'completed' || !task.completedAt) return false;
  return !window || inRange(Date.parse(task.completedAt), window);
}

function countText(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

function when(count: number, text: string): string[] {
  return count > 0 ? [text] : [];
}

const finishedCount = (n: number) => countText(n, 'finished piece of work', 'finished pieces of work');
const blockedCount = (n: number) => countText(n, 'blocked piece of work', 'blocked pieces of work');

/** The latest verdict per task; a verdict on one criterion does not decide the task. */
function latestVerdicts(events: ActivityEvent[]): Map<string, Verdict> {
  const out = new Map<string, Verdict>();
  for (const e of events) {
    if (e.kind !== 'verdict' || !e.task || e.data.criterion) continue;
    const prior = out.get(e.task.id);
    if (!prior || e.at >= prior.at) out.set(e.task.id, e);
  }
  return out;
}

function qualityOf(finished: Finished[], verdicts: Map<string, Verdict>): ReportQuality {
  const found = finished.flatMap((t) => verdicts.get(t.id) ?? []);
  const problems = { high: 0, medium: 0, low: 0 };
  for (const v of found) {
    problems.high += v.data.findings.high;
    problems.medium += v.data.findings.medium;
    problems.low += v.data.findings.low;
  }
  return {
    finished: finished.length,
    checked: found.length,
    passed: found.filter((v) => v.data.result === 'pass').length,
    failed: found.filter((v) => v.data.result === 'fail').length,
    unchecked: finished.length - found.length,
    problems,
  };
}

function resultsOf(finished: Finished[]): { results: ReportResult[]; undescribed: number } {
  const described = finished.flatMap((t) => {
    const text = t.outcome?.result?.trim();
    return text ? [{ taskId: t.id, text, completedAt: t.completedAt }] : [];
  });
  const results = described.sort((a, b) => a.completedAt.localeCompare(b.completedAt));
  return { results, undescribed: finished.length - described.length };
}

/** Each cost record once; a record with no price counts as unpriced, never as zero. */
function costOf(src: ReportSource, scopeIds: Set<string>): ReportCost {
  const window = src.window;
  const scoped = window
    ? src.events.filter((e) => inRange(Date.parse(e.at), window))
    : src.events.filter((e) => e.task !== undefined && scopeIds.has(e.task.id));
  const slices = costSlices(scoped);
  const prices = slices.flatMap((s) => (s.costUsd === null ? [] : [s.costUsd]));
  return {
    usd: prices.length ? prices.reduce((sum, p) => sum + p, 0) : null,
    pricedRecords: prices.length,
    unpricedRecords: slices.length - prices.length,
  };
}

/** The last state change of each task at or before the end, with its time. */
function lastStates(events: ActivityEvent[], endMs: number): Map<string, LastState> {
  const last = new Map<string, LastState>();
  for (const e of events) {
    if (e.kind !== 'task' || !e.task || !STATE_ACTIONS.includes(e.data.action)) continue;
    if (Date.parse(e.at) > endMs) continue;
    const prior = last.get(e.task.id);
    if (!prior || e.at >= prior.at) last.set(e.task.id, { at: e.at, action: e.data.action });
  }
  return last;
}

/** A period that is still running, or a milestone, reads the plan's status; it has no end yet. */
function isRunning(src: ReportSource): boolean {
  return !src.window || src.window.toMs >= src.now.getTime();
}

/** A closed week reads its last state change; a completion dated after that block ends it by the end. */
function stillBlocked(
  src: ReportSource, task: ReportTask, last: LastState | undefined, endMs: number,
): boolean {
  if (isRunning(src)) return task.status === 'blocked';
  if (last?.action !== 'block') return false;
  const completed = Date.parse(task.completedAt ?? '');
  return !(completed >= Date.parse(last.at) && completed <= endMs);
}

/** Tasks still blocked at the end; the problem comes from the plan's outcome. */
function blockedRisks(src: ReportSource, endMs: number): { risks: ReportRisk[]; undescribed: number } {
  const states = lastStates(src.events, endMs);
  const risks: ReportRisk[] = [];
  let undescribed = 0;
  for (const t of src.tasks) {
    if (!stillBlocked(src, t, states.get(t.id), endMs)) continue;
    const text = t.outcome?.problem?.trim();
    if (!text) {
      undescribed++;
      continue;
    }
    risks.push({ kind: 'blocked', taskId: t.id, text });
  }
  return { risks, undescribed };
}

function heldLabel(kind: string): string {
  return HELD_LABELS[kind] ?? 'A request'; // nativ-allow-fallback: an unlisted kind still reads as a request
}

/** Requests on hold: a high risk is an open risk; a missing or stale explanation is a gap. */
function heldRisks(src: ReportSource, endMs: number): HeldRisks {
  const latest = new Map<string, Decision>();
  for (const e of src.events) {
    if (e.kind !== 'decision' || Date.parse(e.at) > endMs) continue;
    const key = `${e.data.kind}:${e.data.ref}`;
    const prior = latest.get(key);
    if (!prior || e.at >= prior.at) latest.set(key, e);
  }
  const held = [...latest.values()].filter((d) => d.data.action === 'hold');
  const levels = held.map((d) => ({ d, level: src.riskOf(d.data.kind, d.data.ref) }));
  const risks = levels
    .filter(({ level }) => level === 'high')
    .map(({ d }): ReportRisk => ({
      kind: 'held', taskId: null, text: `${heldLabel(d.data.kind)} is on hold at high risk`,
    }));
  const unknown = levels.filter(({ level }) => level === null).length;
  return { risks, unknown };
}

function datesOf(src: ReportSource, finished: Finished[]): { from: string | null; to: string | null } {
  if (src.window) return { from: src.window.from, to: src.window.to };
  const dated = finished.map((t) => t.completedAt).sort();
  if (dated.length === 0) return { from: null, to: null };
  return { from: src.dayOf(dated[0]), to: src.dayOf(dated[dated.length - 1]) };
}

function earliestMs(src: ReportSource, finished: Finished[]): number | null {
  if (src.window) return src.window.fromMs;
  if (finished.length === 0) return null;
  return Math.min(...finished.map((t) => Date.parse(t.completedAt)));
}

interface Gaps {
  undated: number;
  undescribed: number;
  unchecked: number;
  blockedUndescribed: number;
  heldUnknown: number;
  cost: ReportCost;
  prunedThrough: string | null;
  earliest: number | null;
}

function costGaps(cost: ReportCost): string[] {
  if (cost.pricedRecords + cost.unpricedRecords === 0) {
    return ['No AI usage was recorded for this period, so no cost is known'];
  }
  const records = countText(cost.unpricedRecords, 'AI usage record', 'AI usage records');
  return when(cost.unpricedRecords, `Price missing: ${records}, so the cost is partial`);
}

function prunedGaps(prunedThrough: string | null, earliest: number | null): string[] {
  if (!prunedThrough || earliest === null) return [];
  return Date.parse(prunedThrough) >= earliest ? [PRUNED_NOTE] : [];
}

/** Every place the report could not know something, named in words. */
function missingOf(g: Gaps): string[] {
  return [
    ...when(g.undated, `Completion date missing: ${finishedCount(g.undated)}`),
    ...when(g.undescribed, `Plain description missing: ${finishedCount(g.undescribed)}`),
    ...when(g.unchecked, `Independent check not on record: ${finishedCount(g.unchecked)}`),
    ...when(g.blockedUndescribed, `Plain problem missing: ${blockedCount(g.blockedUndescribed)}`),
    ...when(g.heldUnknown, `Risk not known: ${countText(g.heldUnknown, 'request', 'requests')} on hold`),
    ...costGaps(g.cost),
    ...prunedGaps(g.prunedThrough, g.earliest),
  ];
}

/** The report from a prepared source. Pure: nothing is read or written here. */
export function buildBusinessReport(src: ReportSource): BusinessReport {
  const finished = src.tasks.filter((t): t is Finished => isFinished(t, src.window));
  const ids = new Set(src.tasks.map((t) => t.id));
  const endMs = src.window ? src.window.toMs : Infinity;
  const quality = qualityOf(finished, latestVerdicts(src.events));
  const { results, undescribed } = resultsOf(finished);
  const cost = costOf(src, ids);
  const blocked = blockedRisks(src, endMs);
  const held = heldRisks(src, endMs);
  const dates = datesOf(src, finished);
  const undated = src.window ? 0 : src.tasks.filter((t) => t.status === 'completed' && !t.completedAt).length;
  return {
    title: src.title,
    from: dates.from,
    to: dates.to,
    results,
    quality,
    cost,
    openRisks: [...blocked.risks, ...held.risks],
    missing: missingOf({
      undated, undescribed, unchecked: quality.unchecked, blockedUndescribed: blocked.undescribed,
      heldUnknown: held.unknown, cost, prunedThrough: src.prunedThrough, earliest: earliestMs(src, finished),
    }),
  };
}
