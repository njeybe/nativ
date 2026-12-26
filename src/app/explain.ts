// Explain use case: reads the plain explanation a request carries and saves it once the request is filed.
import fs from 'node:fs';
import {
  checkExplanation, contentVersion, saveExplanation, type Explanation, type ExplanationFieldError,
  type ExplanationKind,
} from '../modules/governance/index.js';
import { changeContent, type PlanChange } from '../modules/governance/index.js';
import { lessonContent, type Learning } from '../modules/learning/index.js';

export const EXPLAIN_FIELDS = [
  'question', 'yesEffect', 'noEffect', 'yesLabel', 'noLabel', 'riskLevel', 'riskReason',
  'reversible', 'reversibleNote', 'advice', 'adviceReason',
] as const;

export const NO_EXPLANATION_NOTE =
  'No plain explanation yet: the owner sees "no plain explanation yet". ' +
  `Give an explain object with these fields: ${EXPLAIN_FIELDS.join(', ')}.`;

export interface ExplainArg {
  explanation?: Explanation;
  error?: string;
}

/** A refusal names each field next to what to fix; a refused request is not filed. */
function explainRefusal(errors: ExplanationFieldError[]): ExplainArg {
  const lines = errors.map((e) => `  ${e.field}: ${e.message}`);
  return { error: ['Not filed: the plain explanation needs these fixes.', ...lines].join('\n') };
}

/** Checks an explain object from MCP or from a parsed file; undefined means no explanation was given. */
export function checkExplainValue(raw: unknown): ExplainArg {
  if (raw === undefined) return {};
  const errors = checkExplanation(raw);
  if (errors.length) return explainRefusal(errors);
  return { explanation: raw as Explanation };
}

function parseExplainText(text: string, source: string): ExplainArg {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (err) {
    return { error: `The explanation in ${source} is not valid JSON: ${(err as Error).message}` };
  }
  return checkExplainValue(parsed);
}

/** The explanation from --explain: JSON text, or the file at that path when the text does not start with `{`. */
export function readExplainArg(value?: string): ExplainArg {
  if (value === undefined) return {};
  const text = value.trim();
  if (text.startsWith('{')) return parseExplainText(text, 'the --explain value');
  let raw: string;
  try {
    raw = fs.readFileSync(text, 'utf8');
  } catch (err) {
    return { error: `Cannot read the explanation file ${text}: ${(err as Error).message}` };
  }
  return parseExplainText(raw, text);
}

/** Puts the explanation note into a JSON reply as a field, so the reply still parses. */
export function withExplanationNote<T extends object>(
  reply: T, note: string | undefined,
): T | (T & { explanationNote: string }) {
  return note ? { ...reply, explanationNote: note } : reply;
}

export interface FiledRequest {
  kind: ExplanationKind;
  ref: string;
  /** The exact content the owner decides on; a later change makes the explanation stale. */
  content: string;
}

/** Saves the explanation for a filed request. Returns the stderr line to show, or nothing when saved. */
export function recordExplanation(
  root: string, request: FiledRequest, explanation: Explanation | undefined,
): string | undefined {
  if (!explanation) return NO_EXPLANATION_NOTE;
  const role = process.env.NATIV_ROLE?.trim() || 'owner';
  const key = { kind: request.kind, ref: request.ref, version: contentVersion(request.content) };
  const saved = saveExplanation(root, key, explanation, { role, from: 'request' });
  if (saved.saved) return undefined;
  return saved.errors.map((e) => `${e.field}: ${e.message}`).join('\n');
}

export const planChangeRequest = (change: PlanChange): FiledRequest => ({
  kind: 'plan-change', ref: change.id, content: changeContent(change),
});

export const lessonRequest = (item: Learning): FiledRequest => ({
  kind: 'lesson', ref: item.id, content: lessonContent(item),
});

export interface FiledEscalation {
  escalationId: string;
  type: string;
  summary: string;
  affected: string[];
}

export const escalationRequest = (item: FiledEscalation): FiledRequest => ({
  kind: 'escalation', ref: item.escalationId, content: JSON.stringify([item.type, item.summary, item.affected]),
});
