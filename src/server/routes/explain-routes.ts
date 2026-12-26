// Studio explanations: reads the saved plain explanation of each record and starts a person's request to write one.
import {
  loadSubject, subjectKey, writeExplanation, type ExplainSubject, type WriteOptions,
} from '../../modules/execution/index.js';
import {
  EXPLANATION_KINDS, readExplanation, readExplanationRecord, type ExplanationKind, type ExplanationSave,
} from '../../modules/governance/index.js';
import { HttpError } from '../../modules/studio/index.js';

export type ExplanationWriter = (root: string, subject: ExplainSubject, opts: WriteOptions) => Promise<ExplanationSave>;

export interface ExplanationDeps {
  write?: ExplanationWriter;
}

const MAX_IDS = 100;
const WRITE_FAILED = 'The explanation was not written. Ask again to retry.';
const inFlight = new Map<string, Promise<void>>();
const failures = new Map<string, string>();

function isKind(value: unknown): value is ExplanationKind {
  return (EXPLANATION_KINDS as readonly unknown[]).includes(value);
}

function kindError(): HttpError {
  return new HttpError(400, 'VALIDATION_ERROR', `kind must be one of: ${EXPLANATION_KINDS.join(', ')}`);
}

// One request per record: the pair is the key, so two records of different kinds never share a slot.
function recordKey(kind: string, id: string): string {
  return JSON.stringify([kind, id]);
}

function requestFields(body: Record<string, unknown>) {
  if (!isKind(body.kind)) throw kindError();
  if (typeof body.id !== 'string' || !body.id.trim()) {
    throw new HttpError(400, 'VALIDATION_ERROR', '"id" is required');
  }
  if (body.again !== undefined && typeof body.again !== 'boolean') {
    throw new HttpError(400, 'VALIDATION_ERROR', '"again" must be true or false');
  }
  return { kind: body.kind, id: body.id.trim(), again: body.again === true };
}

function recordOutcome(key: string, saved: ExplanationSave): void {
  if (saved.saved) {
    failures.delete(key);
    return;
  }
  failures.set(key, saved.errors.map((e) => `${e.field}: ${e.message}`).join('; '));
}

// The writer runs in the background: the request answers at once and the result shows on the next read.
function startWrite(
  root: string, subject: ExplainSubject, key: string, opts: WriteOptions, write: ExplanationWriter,
): void {
  const run = Promise.resolve()
    .then(() => write(root, subject, opts))
    .then(
      (saved) => recordOutcome(key, saved),
      () => {
        failures.set(key, WRITE_FAILED);
      },
    )
    .finally(() => inFlight.delete(key));
  inFlight.set(key, run);
}

/** POST /api/pipeline/explanations/request: a person asks for an explanation, or a simpler one when again is set. */
export function handleExplanationRequest(
  root: string, body: Record<string, unknown>, deps: ExplanationDeps = {},
) {
  const { kind, id, again } = requestFields(body);
  const subject = loadSubject(root, kind, id);
  if (!subject) throw new HttpError(400, 'RECORD_NOT_FOUND', `No ${kind} record named ${id}`);
  const key = recordKey(kind, id);
  if (inFlight.has(key)) return { ok: true, status: 'running', kind, id } as const;
  const current = readExplanation(root, subjectKey(subject));
  const previous = current === null || current === 'stale' ? undefined : current;
  if (previous && !again) return { ok: true, status: 'current', kind, id } as const;
  failures.delete(key);
  const opts = { from: previous ? 'rewrite' : 'review', previous } as const;
  startWrite(root, subject, key, opts, deps.write ?? writeExplanation);
  return { ok: true, status: 'queued', kind, id } as const;
}

function explanationItem(root: string, kind: ExplanationKind, id: string) {
  const key = recordKey(kind, id);
  const base = { id, pending: inFlight.has(key), failure: failures.get(key) ?? null };
  const subject = loadSubject(root, kind, id);
  if (!subject) return { ...base, state: 'none', explanation: null, author: null } as const;
  const stored = readExplanationRecord(root, subjectKey(subject));
  if (stored) {
    const author = { ...stored.author, savedAt: stored.savedAt };
    return { ...base, state: 'current', explanation: stored.explanation, author } as const;
  }
  const isStale = readExplanation(root, subjectKey(subject)) === 'stale';
  return { ...base, state: isStale ? 'stale' : 'none', explanation: null, author: null } as const;
}

/** GET /api/pipeline/explanations?kind=&ids=: the current explanation per record, or stale, or none. */
export function handleExplanations(root: string, params: URLSearchParams) {
  const kind = params.get('kind');
  if (!isKind(kind)) throw kindError();
  const ids = (params.get('ids') ?? '').split(',').map((id) => id.trim()).filter((id) => id !== '');
  if (ids.length === 0) throw new HttpError(400, 'VALIDATION_ERROR', '"ids" is required');
  if (ids.length > MAX_IDS) throw new HttpError(400, 'VALIDATION_ERROR', `At most ${MAX_IDS} ids per read`);
  return { ok: true, kind, explanations: ids.map((id) => explanationItem(root, kind, id)) };
}
