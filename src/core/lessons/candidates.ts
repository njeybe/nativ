import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { fingerprint, type FingerprintInput } from './fingerprint.js';

export const MAX_OPEN = 50;
export const MAX_EVIDENCE = 10;
const DAY = 86400000;
const EXPIRE_MS = 30 * DAY;
const REJECT_MS = 90 * DAY;

export interface Evidence {
  taskId: string;
  eventId: string;
  at?: string;
}

export const THRESHOLD = 0.5;
const BONUS = 0.1;

export interface ConfidenceOpts {
  answerAreas?: string[];
  /** Other candidates, to find settled escalations in the same area. */
  others?: Candidate[];
}

export interface Candidate {
  id: string;
  fingerprint: string;
  kind: string;
  area: string;
  role: string;
  codes: string[];
  evidence: Evidence[];
  confidence: number;
  firstAt: string;
  lastAt: string;
  status: 'open' | 'drafted' | 'rejected' | 'expired';
  learningId?: string;
}

export interface CandidateStore {
  candidates: Candidate[];
  /** Rejected fingerprint to the time it was rejected (ms). */
  rejected: Record<string, number>;
}

export function loadCandidates(file: string): CandidateStore {
  if (!existsSync(file)) return { candidates: [], rejected: {} };
  const store = JSON.parse(readFileSync(file, 'utf-8')) as CandidateStore;
  return { ...store, candidates: collapseDuplicates(store.candidates) };
}

function isLive(c: Candidate): boolean {
  return c.status === 'open' || c.status === 'drafted';
}

function mergeGroup(group: Candidate[]): Candidate {
  const keeper = group.find((c) => c.status === 'drafted') ?? group[0];
  const seen = new Set<string>();
  const evidence = group.flatMap((c) => c.evidence).filter((e) => {
    const key = `${e.taskId}/${e.eventId}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  const lastAt = group.map((c) => c.lastAt).sort().at(-1) ?? keeper.lastAt;
  return { ...keeper, evidence: evidence.slice(-MAX_EVIDENCE), lastAt };
}

/** One live candidate per id; a store written by 3.8.2 holds many copies. */
function collapseDuplicates(candidates: Candidate[]): Candidate[] {
  const groups = new Map<string, Candidate[]>();
  for (const c of candidates.filter(isLive)) groups.set(c.id, [...(groups.get(c.id) ?? []), c]);
  const done = new Set<string>();
  const result: Candidate[] = [];
  for (const c of candidates) {
    if (!isLive(c)) {
      result.push(c);
      continue;
    }
    if (done.has(c.id)) continue;
    done.add(c.id);
    result.push(mergeGroup(groups.get(c.id) ?? [c]));
  }
  return result;
}

export function saveCandidates(file: string, store: CandidateStore): void {
  writeFileSync(file, JSON.stringify(store, null, 2) + '\n');
}

function isOpen(c: Candidate): boolean {
  return c.status === 'open';
}

function newCandidate(fp: string, sig: FingerprintInput, ev: Evidence, now: number): Candidate {
  const at = new Date(now).toISOString();
  return {
    id: `lc-${fp}`, fingerprint: fp, kind: sig.kind, area: sig.area ?? '', role: sig.role ?? '',
    codes: [...new Set<string>(sig.codes ?? [])].sort().slice(0, 5), evidence: [{ ...ev, at: ev.at ?? at }],
    confidence: 0, firstAt: at, lastAt: at, status: 'open',
  };
}

/** Adds one piece of evidence; a recently rejected fingerprint and a full store are skipped. */
export function addEvidence(
  store: CandidateStore, sig: FingerprintInput, ev: Evidence, now: number,
): CandidateStore {
  const fp = fingerprint(sig);
  const rejectedAt = store.rejected[fp];
  if (rejectedAt !== undefined && now - rejectedAt < REJECT_MS) return store;
  const rejected = { ...store.rejected };
  delete rejected[fp];
  const existing = store.candidates.find((c) => c.fingerprint === fp && isLive(c));
  if (!existing) {
    if (store.candidates.filter(isOpen).length >= MAX_OPEN) return store;
    return { rejected, candidates: [...store.candidates, newCandidate(fp, sig, ev, now)] };
  }
  const stamped = { ...ev, at: ev.at ?? new Date(now).toISOString() };
  const evidence = [...existing.evidence, stamped].slice(-MAX_EVIDENCE);
  const updated = { ...existing, evidence, lastAt: new Date(now).toISOString() };
  return { rejected, candidates: store.candidates.map((c) => (c === existing ? updated : c)) };
}

function hasAnswerInArea(c: Candidate, opts: ConfidenceOpts): boolean {
  if (opts.answerAreas?.includes(c.area)) return true;
  return (opts.others ?? []).some(
    (o) => o !== c && o.kind.startsWith('escalate') && o.area === c.area);
}

/** 0.2 for one task, 0.5 for two, 0.8 for three or more within 30 days; +0.1 with an answer. */
export function confidenceOf(c: Candidate, now: number, opts: ConfidenceOpts = {}): number {
  const recent = c.evidence.filter((e) => now - Date.parse(e.at ?? c.lastAt) <= EXPIRE_MS);
  const tasks = new Set(recent.map((e) => e.taskId)).size;
  if (tasks === 0) return 0;
  const base = tasks >= 3 ? 0.8 : tasks === 2 ? 0.5 : 0.2;
  return Math.min(1, hasAnswerInArea(c, opts) ? base + BONUS : base);
}

/** Open candidates whose confidence reaches the threshold. */
export function overThreshold(store: CandidateStore): Candidate[] {
  return store.candidates.filter((c) => isOpen(c) && c.confidence >= THRESHOLD);
}

/** Marks the candidate rejected and remembers its fingerprint. */
export function rejectCandidate(store: CandidateStore, fp: string, now: number): CandidateStore {
  const candidates = store.candidates.map((c) =>
    c.fingerprint === fp && isOpen(c) ? { ...c, status: 'rejected' as const } : c);
  return { candidates, rejected: { ...store.rejected, [fp]: now } };
}

/** Open candidates with no new evidence for 30 days expire. */
export function expireCandidates(store: CandidateStore, now: number): CandidateStore {
  const candidates = store.candidates.map((c) =>
    isOpen(c) && now - Date.parse(c.lastAt) > EXPIRE_MS ? { ...c, status: 'expired' as const } : c);
  return { ...store, candidates };
}
