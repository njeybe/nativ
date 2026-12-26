// Requests on hold that still wait: a held request counts only while its stored record is open.
import { type ActivityEvent } from '../modules/insights/index.js';
import type { RiskReader } from './business-report.js';

/** A request as its store records it; a request with no record here no longer exists. */
export interface RequestRecord {
  kind: string;
  ref: string;
  open: boolean;
  /** When it was settled; null while open, or when the record keeps no date. */
  settledAt: string | null;
}

export interface HeldRequest { kind: string; ref: string; level: string | null }

type Decision = Extract<ActivityEvent, { kind: 'decision' }>;

/** The latest decision per request up to the end, kept when that decision is a hold. */
function latestHolds(events: ActivityEvent[], endMs: number): Decision[] {
  const latest = new Map<string, Decision>();
  for (const e of events) {
    if (e.kind !== 'decision' || Date.parse(e.at) > endMs) continue;
    const key = `${e.data.kind}:${e.data.ref}`;
    const prior = latest.get(key);
    if (!prior || e.at >= prior.at) latest.set(key, e);
  }
  return [...latest.values()].filter((d) => d.data.action === 'hold');
}

/** Still waiting at the end: open now, or in a closed week settled after the week's end. */
function waitingAt(record: RequestRecord, closed: boolean, endMs: number): boolean {
  if (record.open) return true;
  return closed && record.settledAt !== null && Date.parse(record.settledAt) > endMs;
}

/** The held requests that still wait at the end, each with the level its explanation gives. */
export function heldRequests(
  events: ActivityEvent[], requests: RequestRecord[], endMs: number, closed: boolean, riskOf: RiskReader,
): HeldRequest[] {
  const records = new Map(requests.map((r) => [`${r.kind}:${r.ref}`, r]));
  const waiting: HeldRequest[] = [];
  for (const d of latestHolds(events, endMs)) {
    const record = records.get(`${d.data.kind}:${d.data.ref}`);
    if (!record || !waitingAt(record, closed, endMs)) continue;
    waiting.push({ kind: d.data.kind, ref: d.data.ref, level: riskOf(d.data.kind, d.data.ref) });
  }
  return waiting;
}
