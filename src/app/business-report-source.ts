// Reads the stored plan, task archives, event log and calendar, then builds the business report from them.
import fs from 'node:fs';
import path from 'node:path';
import {
  loadPlan, resolveState, statePath, type MasterPlan, type MasterPlanMilestone, type MasterPlanTask,
  type MilestoneArchiveInfo,
} from '../modules/state/index.js';
import { readCoveredThrough, readEvents } from '../modules/insights/index.js';
import { escalationStore, loadPlanChanges } from '../modules/governance/index.js';
import { listLearnings } from '../modules/learning/index.js';
import { loadCodeStyle } from '../modules/guards/index.js';
import {
  buildBusinessReport, type BusinessReport, type ReportTask, type ReportWindow, type RiskReader,
} from './business-report.js';
import type { RequestRecord } from './business-report-requests.js';

export const REPORT_PERIODS = ['this-week', 'last-week', 'milestone'] as const;
export type ReportPeriod = (typeof REPORT_PERIODS)[number];

export interface BusinessReportInput {
  period: string;
  milestoneId?: string;
  now: Date;
  timeZone: string;
  riskOf: RiskReader;
}

interface CivilDate { y: number; m: number; d: number }
interface Civil extends CivilDate { weekday: number; h: number; min: number; s: number }

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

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

/** Every stored request with its open state; a record that was deleted is simply absent. */
function readRequests(root: string): RequestRecord[] {
  const loaded = loadPlanChanges(root);
  if (loaded.unreadable) throw new Error('The plan changes file cannot be read');
  const changes = loaded.changes.map((c): RequestRecord => ({
    kind: 'plan_change', ref: c.id, open: c.status === 'proposed', settledAt: c.decidedAt ?? null,
  }));
  const lessons = listLearnings(root).map((l): RequestRecord => ({
    kind: 'lesson', ref: l.id, open: l.status === 'proposed', settledAt: l.decidedAt ?? null,
  }));
  const escalations = escalationStore.loadEscalationFile(root, path.basename(root)).escalations
    .map((e): RequestRecord => ({
      kind: 'escalation', ref: e.id, open: e.status === 'pending_review', settledAt: e.resolvedAt ?? null,
    }));
  const styles = (loadCodeStyle(root).file?.decisions ?? []).map((d): RequestRecord => ({
    kind: 'style', ref: d.rule, open: d.status === 'pending', settledAt: d.decidedAt,
  }));
  return [...changes, ...lessons, ...escalations, ...styles];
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
  let requests: RequestRecord[];
  try {
    all = plan.milestones.flatMap((m) => tasksOfMilestone(root, m));
    requests = readRequests(root);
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
    requests,
    prunedThrough: readCoveredThrough(root),
    dayOf: (at) => ymd(civilOf(Date.parse(at), timeZone)),
    riskOf: input.riskOf,
    now: input.now,
  });
}
