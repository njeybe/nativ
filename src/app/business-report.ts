// Business report: what finished, how it was checked, what it cost and what is at risk.
// Reads stored records only, no model call. Weeks run Monday to Sunday in the given time zone.
import fs from 'node:fs';
import path from 'node:path';
import { explanationPath, type StoredExplanation } from '../modules/governance/index.js';
import {
  loadPlan, resolveState, statePath, type MasterPlan, type MasterPlanMilestone, type MasterPlanTask,
  type MilestoneArchiveInfo, type TaskOutcome,
} from '../modules/state/index.js';
import {
  costSlices, readCoveredThrough, readEvents, type ActivityEvent,
} from '../modules/insights/index.js';

export const REPORT_PERIODS = ['this-week', 'last-week', 'milestone'] as const;
export type ReportPeriod = (typeof REPORT_PERIODS)[number];

export interface BusinessReportInput {
  period: string;
  milestoneId?: string;
  now: Date;
  timeZone: string;
}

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
  riskOf: (kind: string, ref: string) => string | null;
  now: Date;
}

type Verdict = Extract<ActivityEvent, { kind: 'verdict' }>;
type Decision = Extract<ActivityEvent, { kind: 'decision' }>;
type Finished = ReportTask & { completedAt: string };

interface CivilDate { y: number; m: number; d: number }
interface Civil extends CivilDate { weekday: number; h: number; min: number; s: number }

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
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

/** The wall-clock parts of an instant in a time zone. */
function civilOf(instant: number, timeZone: string): Civil {
  const format = new Intl.DateTimeFormat('en-US', {
    timeZone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric',
    hour: 'numeric', minute: 'numeric', second: 'numeric', weekday: 'short',
  });
  const parts = new Map(format.formatToParts(instant).map((p): [string, string] => [p.type, p.value]));
  const num = (type: string) => Number(parts.get(type));
  return {
    y: num('year'), m: num('month'), d: num('day'), h: num('hour'), min: num('minute'), s: num('second'),
    weekday: WEEKDAYS.indexOf(String(parts.get('weekday'))),
  };
}

/** How far a time zone's wall clock runs ahead of UTC at an instant. */
function offsetMs(instant: number, timeZone: string): number {
  const c = civilOf(instant, timeZone);
  return Date.UTC(c.y, c.m - 1, c.d, c.h, c.min, c.s) - (instant - (instant % 1000));
}

/** The instant a calendar day begins in a time zone. */
function dayStartMs(day: CivilDate, timeZone: string): number {
  const wall = Date.UTC(day.y, day.m - 1, day.d);
  const guess = wall - offsetMs(wall, timeZone);
  return wall - offsetMs(guess, timeZone);
}

function addDays(day: CivilDate, n: number): CivilDate {
  const t = new Date(Date.UTC(day.y, day.m - 1, day.d + n));
  return { y: t.getUTCFullYear(), m: t.getUTCMonth() + 1, d: t.getUTCDate() };
}

const pad2 = (n: number) => String(n).padStart(2, '0');
const ymd = (day: CivilDate) => `${day.y}-${pad2(day.m)}-${pad2(day.d)}`;

/** The Monday-to-Sunday week that contains now, or the one before it. */
export function weekWindow(now: Date, timeZone: string, period: 'this-week' | 'last-week'): ReportWindow {
  const today = civilOf(now.getTime(), timeZone);
  const sinceMonday = (today.weekday + 6) % 7;
  const weeksBack = period === 'last-week' ? 7 : 0;
  const monday = addDays(today, -sinceMonday - weeksBack);
  const fromMs = dayStartMs(monday, timeZone);
  if (period === 'this-week') return { fromMs, toMs: now.getTime(), from: ymd(monday), to: ymd(today) };
  const sunday = addDays(monday, 6);
  const nextMondayMs = dayStartMs(addDays(monday, 7), timeZone);
  return { fromMs, toMs: nextMondayMs - 1, from: ymd(monday), to: ymd(sunday) };
}

/** The time zone of this machine, for the CLI and for requests that name none. */
export function localTimeZone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone;
}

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
function lastStates(events: ActivityEvent[], endMs: number): Map<string, { at: string; action: string }> {
  const last = new Map<string, { at: string; action: string }>();
  for (const e of events) {
    if (e.kind !== 'task' || !e.task || !STATE_ACTIONS.includes(e.data.action)) continue;
    if (Date.parse(e.at) > endMs) continue;
    const prior = last.get(e.task.id);
    if (!prior || e.at >= prior.at) last.set(e.task.id, { at: e.at, action: e.data.action });
  }
  return last;
}

/** Tasks whose last state change is a block; the problem comes from the plan's outcome. */
function blockedRisks(src: ReportSource, endMs: number): { risks: ReportRisk[]; undescribed: number } {
  const states = lastStates(src.events, endMs);
  const current = !src.window || src.window.toMs >= src.now.getTime();
  const risks: ReportRisk[] = [];
  let undescribed = 0;
  for (const t of src.tasks) {
    const last = states.get(t.id);
    const blocked = last ? last.action === 'block' : current && t.status === 'blocked';
    if (!blocked) continue;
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

/** Requests on hold whose latest decision is a hold and whose explanation says high risk. */
function heldRisks(src: ReportSource, endMs: number): ReportRisk[] {
  const latest = new Map<string, Decision>();
  for (const e of src.events) {
    if (e.kind !== 'decision' || Date.parse(e.at) > endMs) continue;
    const key = `${e.data.kind}:${e.data.ref}`;
    const prior = latest.get(key);
    if (!prior || e.at >= prior.at) latest.set(key, e);
  }
  return [...latest.values()]
    .filter((d) => d.data.action === 'hold' && src.riskOf(d.data.kind, d.data.ref) === 'high')
    .map((d): ReportRisk => ({
      kind: 'held', taskId: null, text: `${heldLabel(d.data.kind)} is on hold at high risk`,
    }));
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
  const dates = datesOf(src, finished);
  const undated = src.window ? 0 : src.tasks.filter((t) => t.status === 'completed' && !t.completedAt).length;
  return {
    title: src.title,
    from: dates.from,
    to: dates.to,
    results,
    quality,
    cost,
    openRisks: [...blocked.risks, ...heldRisks(src, endMs)],
    missing: missingOf({
      undated,
      undescribed,
      unchecked: quality.unchecked,
      blockedUndescribed: blocked.undescribed,
      cost,
      prunedThrough: src.prunedThrough,
      earliest: earliestMs(src, finished),
    }),
  };
}

function archivedTasks(root: string, m: MasterPlanMilestone, info: MilestoneArchiveInfo): MasterPlanTask[] {
  const file = path.join(statePath(resolveState(root), 'archiveDir'), `${m.id}.json`);
  let saved: { tasks?: MasterPlanTask[] };
  try {
    saved = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (err) {
    throw new Error(`The archive of ${m.id} cannot be read: ${(err as Error).message}`);
  }
  if (!Array.isArray(saved.tasks)) throw new Error(`The archive of ${m.id} has no task list`);
  const dropped = new Set(info.droppedTaskIds ?? []);
  return saved.tasks.filter((t) => info.taskIds.includes(t.id) && !dropped.has(t.id));
}

function toReportTask(milestoneId: string, t: MasterPlanTask): ReportTask {
  return { id: t.id, milestoneId, status: t.status, completedAt: t.completedAt, outcome: t.outcome };
}

/** Live tasks, plus the archived ones read from the milestone's archive file. */
function tasksOfMilestone(root: string, m: MasterPlanMilestone): ReportTask[] {
  const live = m.tasks.map((t) => toReportTask(m.id, t));
  if (!m.archived) return live;
  return [...live, ...archivedTasks(root, m, m.archived).map((t) => toReportTask(m.id, t))];
}

function checkInput(input: BusinessReportInput): string | null {
  if (!REPORT_PERIODS.includes(input.period as ReportPeriod)) {
    return `period must be one of: ${REPORT_PERIODS.join(', ')}`;
  }
  try {
    civilOf(input.now.getTime(), input.timeZone);
  } catch {
    return `Unknown time zone: ${input.timeZone}`;
  }
  return null;
}

/** The risk of the latest saved explanation for a request, read from the explanation store. */
function riskLevelOf(root: string, kind: string, ref: string): string | null {
  const file = explanationPath(root);
  if (!fs.existsSync(file) || !fs.readFileSync(file, 'utf8').trim()) return null;
  const parsed = JSON.parse(fs.readFileSync(file, 'utf8')) as { entries?: StoredExplanation[] };
  const saved = (parsed.entries ?? []).filter((e) => e.kind === kind && e.ref === ref);
  saved.sort((a, b) => a.savedAt.localeCompare(b.savedAt));
  const latest = saved.at(-1);
  return latest ? latest.explanation.riskLevel : null;
}

function titleOf(period: ReportPeriod, milestone: MasterPlanMilestone | undefined): string {
  if (period === 'milestone') return milestone?.outcomeName ?? milestone?.name ?? '';
  return period === 'this-week' ? 'This week' : 'Last week';
}

function scopeTasks(all: ReportTask[], milestone: MasterPlanMilestone | undefined): ReportTask[] {
  return milestone ? all.filter((t) => t.milestoneId === milestone.id) : all;
}

/** The business report for a period, read from the stored plan, archives and event log. */
export function businessReport(
  root: string, input: BusinessReportInput,
): BusinessReport | { error: string } {
  const problem = checkInput(input);
  if (problem) return { error: problem };
  const period = input.period as ReportPeriod;
  const plan: MasterPlan | null = loadPlan(statePath(resolveState(root), 'plan'));
  if (!plan) return { error: 'No master plan found' };
  const milestone = period === 'milestone' ? plan.milestones.find((m) => m.id === input.milestoneId) : undefined;
  if (period === 'milestone' && !milestone) return { error: `Milestone [${input.milestoneId ?? ''}] not found` };
  let all: ReportTask[];
  try {
    all = plan.milestones.flatMap((m) => tasksOfMilestone(root, m));
  } catch (err) {
    return { error: (err as Error).message };
  }
  const window = period === 'milestone' ? null : weekWindow(input.now, input.timeZone, period);
  const timeZone = input.timeZone;
  return buildBusinessReport({
    title: titleOf(period, milestone),
    window,
    tasks: scopeTasks(all, milestone),
    events: readEvents(root).events,
    prunedThrough: readCoveredThrough(root),
    dayOf: (at) => ymd(civilOf(Date.parse(at), timeZone)),
    riskOf: (kind, ref) => riskLevelOf(root, kind, ref),
    now: input.now,
  });
}

function bullets(items: string[]): string[] {
  return items.length ? items.map((item) => `- ${item}`) : ['- None'];
}

function costLine(cost: ReportCost): string {
  if (cost.usd === null) return 'No cost estimate is available.';
  return `About $${cost.usd.toFixed(2)} across ${cost.pricedRecords} priced records`;
}

/** The report as plain text to copy: title, dates and the sections. */
export function renderBusinessReport(report: BusinessReport): string {
  const q = report.quality;
  return [
    report.title,
    report.from && report.to ? `${report.from} to ${report.to}` : 'No dated work in this period',
    '',
    'Results',
    ...bullets(report.results.map((r) => r.text)),
    '',
    'Quality',
    ...bullets([
      `${q.finished} finished, ${q.passed} passed an independent check, ${q.failed} failed, ${q.unchecked} not checked`,
      `Problems found: ${q.problems.high} high, ${q.problems.medium} medium, ${q.problems.low} low`,
    ]),
    '',
    'Cost',
    ...bullets([costLine(report.cost)]),
    '',
    'Open risks',
    ...bullets(report.openRisks.map((r) => r.text)),
    '',
    'What is missing',
    ...bullets(report.missing),
  ].join('\n');
}
