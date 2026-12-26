// The one writer of explanations.json: each save holds the file lock and replaces the file atomically.
import crypto from 'node:crypto';
import fs from 'node:fs';
import { resolveState, statePath, withFileLockSync, writeJsonAtomicSync } from '../../modules/state/index.js';
import { checkExplanation, type Explanation, type ExplanationFieldError } from './format.js';

export const EXPLANATION_KINDS = [
  'plan-change', 'lesson', 'escalation', 'style', 'release', 'proof', 'access',
] as const;
export const AUTHOR_FROMS = ['request', 'review', 'rewrite'] as const;
const MAX_ENTRIES = 500;

export type ExplanationKind = (typeof EXPLANATION_KINDS)[number];

/** A version is a hash of the exact content the person decides on. */
export interface ExplanationKey {
  kind: ExplanationKind;
  ref: string;
  version: string;
}

export interface ExplanationAuthor {
  role: string;
  model?: string;
  from: (typeof AUTHOR_FROMS)[number];
}

export interface StoredExplanation extends ExplanationKey {
  explanation: Explanation;
  author: ExplanationAuthor;
  savedAt: string;
}

export type ExplanationRead = Explanation | 'stale' | null;

export type ExplanationSave =
  | { saved: true; entry: StoredExplanation }
  | { saved: false; errors: ExplanationFieldError[] };

export function explanationPath(root: string): string {
  return statePath(resolveState(root), 'explanations');
}

export function contentVersion(content: string): string {
  return crypto.createHash('sha256').update(content).digest('hex');
}

function readEntries(file: string): StoredExplanation[] {
  if (!fs.existsSync(file)) return [];
  const raw = fs.readFileSync(file, 'utf8');
  // The lock helpers create an empty placeholder before the first write.
  if (!raw.trim()) return [];
  const parsed = JSON.parse(raw) as { entries?: StoredExplanation[] };
  return parsed.entries ?? [];
}

function sameRequest(entry: ExplanationKey, key: ExplanationKey): boolean {
  return entry.kind === key.kind && entry.ref === key.ref;
}

/** Null when nothing was saved for this request; 'stale' when the request changed since. */
export function readExplanation(root: string, key: ExplanationKey): ExplanationRead {
  const entry = readEntries(explanationPath(root)).find((e) => sameRequest(e, key));
  if (!entry) return null;
  return entry.version === key.version ? entry.explanation : 'stale';
}

/** The saved entry for this exact version of the request, or null when none matches. */
export function readExplanationRecord(root: string, key: ExplanationKey): StoredExplanation | null {
  const sameVersion = (e: StoredExplanation) => sameRequest(e, key) && e.version === key.version;
  return readEntries(explanationPath(root)).find(sameVersion) ?? null;
}

function checkKeyAndAuthor(key: ExplanationKey, author: ExplanationAuthor): ExplanationFieldError[] {
  const errors: ExplanationFieldError[] = [];
  if (!(EXPLANATION_KINDS as readonly string[]).includes(key.kind)) {
    errors.push({ field: 'kind', message: `kind must be one of: ${EXPLANATION_KINDS.join(', ')}.` });
  }
  if (!key.ref || !key.version) {
    errors.push({ field: 'ref', message: 'ref and version are required to save an explanation.' });
  }
  if (!(AUTHOR_FROMS as readonly string[]).includes(author.from)) {
    errors.push({ field: 'from', message: `from must be one of: ${AUTHOR_FROMS.join(', ')}.` });
  }
  return errors;
}

function pickExplanation(e: Explanation): Explanation {
  return {
    question: e.question, yesEffect: e.yesEffect, noEffect: e.noEffect,
    yesLabel: e.yesLabel, noLabel: e.noLabel,
    riskLevel: e.riskLevel, riskReason: e.riskReason,
    reversible: e.reversible, reversibleNote: e.reversibleNote,
    advice: e.advice, adviceReason: e.adviceReason,
  };
}

/** Refuses what checkExplanation rejects. A save replaces this request's older version. */
export function saveExplanation(
  root: string,
  key: ExplanationKey,
  explanation: Explanation,
  author: ExplanationAuthor,
): ExplanationSave {
  const errors = [...checkExplanation(explanation, author.from), ...checkKeyAndAuthor(key, author)];
  if (errors.length) return { saved: false, errors };
  const file = explanationPath(root);
  return withFileLockSync(file, () => {
    const others = readEntries(file).filter((e) => !sameRequest(e, key));
    const entry: StoredExplanation = {
      kind: key.kind,
      ref: key.ref,
      version: key.version,
      explanation: pickExplanation(explanation),
      author,
      savedAt: new Date().toISOString(),
    };
    const entries = [entry, ...others].slice(0, MAX_ENTRIES);
    writeJsonAtomicSync(file, { version: 1, entries });
    return { saved: true, entry };
  });
}
