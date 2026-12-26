// Usage breakdown: tokens and estimated cost of the cost records in a period, by day, model and role.
// Pure: the caller reads the events. Windows are calendar days (YYYY-MM-DD) in the given time zone.
import { costSlices, doerOf, laneInfos, type ActivityEvent, type Slice } from '../modules/insights/index.js';
import { weekWindow } from './business-report-source.js';

export const BREAKDOWN_PERIODS = ['this-week', 'last-week', 'last-30-days'] as const;
export type BreakdownPeriod = (typeof BREAKDOWN_PERIODS)[number];

export interface BreakdownWindow { from: string; to: string }

export interface UsageRow {
  inputTokens: number;
  outputTokens: number;
  /** Null when no record of the row has a price; a missing price is never zero. */
  estimateUsd: number | null;
  /** Records of the row with no price; they add nothing to the estimate. */
  unpricedRecords: number;
  /** Each cost record counts once. */
  records: number;
}

export interface UsageBreakdown {
  period: BreakdownPeriod;
  from: string;
  to: string;
  total: UsageRow;
  days: (UsageRow & { day: string })[];
  models: (UsageRow & { model: string | null })[];
  roles: (UsageRow & { role: string | null })[];
}

export interface UsageBreakdownInput {
  period: BreakdownPeriod;
  window: BreakdownWindow;
  events: ActivityEvent[];
  timeZone: string;
}

interface Entry { slice: Slice; day: string; role: string | null }

export function isBreakdownPeriod(value: string | null): value is BreakdownPeriod {
  return (BREAKDOWN_PERIODS as readonly (string | null)[]).includes(value);
}

export function isKnownTimeZone(zone: string): boolean {
  try {
    Intl.DateTimeFormat('en-US', { timeZone: zone }).format(0);
    return true;
  } catch {
    return false;
  }
}

/** The calendar day (YYYY-MM-DD) of an instant in a time zone. */
export function calendarDayOf(at: string, timeZone: string): string {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(new Date(at));
  const part = (type: string) => {
    const found = parts.find((p) => p.type === type);
    if (!found) throw new Error(`No ${type} for ${at} in ${timeZone}`);
    return found.value;
  };
  return `${part('year')}-${part('month')}-${part('day')}`;
}

/** The days of a period: the business report's week, or the last 30 days ending today. */
export function breakdownWindow(now: Date, timeZone: string, period: BreakdownPeriod): BreakdownWindow {
  if (period !== 'last-30-days') {
    const week = weekWindow(now, timeZone, period);
    return { from: week.from, to: week.to };
  }
  const to = calendarDayOf(now.toISOString(), timeZone);
  const [y, m, d] = to.split('-').map(Number);
  const from = new Date(Date.UTC(y, m - 1, d - 29)).toISOString().slice(0, 10);
  return { from, to };
}

function emptyRow(): UsageRow {
  return { inputTokens: 0, outputTokens: 0, estimateUsd: null, unpricedRecords: 0, records: 0 };
}

function addRecord(row: UsageRow, slice: Slice): void {
  row.records += 1;
  row.inputTokens += slice.tokens.input;
  row.outputTokens += slice.tokens.output;
  if (slice.costUsd === null) row.unpricedRecords += 1;
  else row.estimateUsd = (row.estimateUsd ?? 0) + slice.costUsd;
}

function groupBy<K>(entries: Entry[], keyOf: (e: Entry) => K): [K, UsageRow][] {
  const rows = new Map<K, UsageRow>();
  for (const e of entries) {
    const key = keyOf(e);
    const row = rows.get(key) ?? emptyRow();
    addRecord(row, e.slice);
    rows.set(key, row);
  }
  return [...rows];
}

const tokensOf = (row: UsageRow) => row.inputTokens + row.outputTokens;
const byTokensDesc = (a: UsageRow, b: UsageRow) => tokensOf(b) - tokensOf(a);

/** The records of the window, grouped by day, model and role; the three totals are the same sum. */
export function usageBreakdown(input: UsageBreakdownInput): UsageBreakdown {
  const infos = laneInfos(input.events);
  const entries = costSlices(input.events).flatMap((slice): Entry[] => {
    const day = calendarDayOf(slice.at, input.timeZone);
    const inWindow = day >= input.window.from && day <= input.window.to;
    return inWindow ? [{ slice, day, role: doerOf(slice.lane, infos).role }] : [];
  });
  const total = emptyRow();
  for (const e of entries) addRecord(total, e.slice);
  return {
    period: input.period,
    from: input.window.from,
    to: input.window.to,
    total,
    days: groupBy(entries, (e) => e.day)
      .map(([day, row]) => ({ day, ...row }))
      .sort((a, b) => a.day.localeCompare(b.day)),
    models: groupBy(entries, (e) => e.slice.model || null)
      .map(([model, row]) => ({ model, ...row }))
      .sort(byTokensDesc),
    roles: groupBy(entries, (e) => e.role)
      .map(([role, row]) => ({ role, ...row }))
      .sort(byTokensDesc),
  };
}
