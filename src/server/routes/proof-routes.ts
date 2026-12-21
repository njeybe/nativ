// The three Studio proof routes: criteria with evidence, one artifact file, and a review decision.
import fs from 'node:fs';
import path from 'node:path';
import { addVerdict } from '../../modules/app/index.js';
import {
  artifactKey, currentProof, loadProof, type ArtifactRecord, type ProofAttempt,
} from '../../modules/gate/index.js';
import { resolveState, statePath } from '../../modules/state/index.js';
import { HttpError, findTask, parseTaskId, readPlan } from '../../modules/studio/index.js';

const MAX_NOTE = 500;
const CONTENT_TYPES: Record<string, string> = {
  '.png': 'image/png',
  '.webm': 'video/webm',
  '.json': 'application/json',
};

export interface ProofArtifactFile {
  file: string;
  contentType: string;
}

function required(value: unknown, field: string): string {
  if (typeof value !== 'string' || !value.trim()) {
    throw new HttpError(400, 'VALIDATION_ERROR', `"${field}" is required`);
  }
  return value.trim();
}

function liveTask(root: string, taskId: string) {
  const task = findTask(readPlan(root), taskId);
  if (!task) throw new HttpError(404, 'NOT_FOUND', `Task [${taskId}] is not in the live plan`);
  return task;
}

const safeName = (text: string): string => text.replace(/[^\w.-]/g, '_');

/** GET /api/pipeline/proofs?task=<id>: each criterion with outcome, reason, stale, manual flag and artifacts. */
export function handleProofs(root: string, params: URLSearchParams) {
  const taskId = parseTaskId(params.get('task'));
  const task = liveTask(root, taskId);
  const attempts = loadProof(root, taskId).attempts;
  const latest = attempts[attempts.length - 1];
  const criteria = currentProof(root, task).criteria.map((c) => ({
    id: c.id,
    text: c.text,
    outcome: c.outcome,
    reason: c.reason,
    stale: c.stale,
    manualReview: task.acceptanceMap?.criteria[c.id]?.review !== undefined,
    artifacts: c.artifacts ?? [],
  }));
  return { ok: true, task: taskId, attempt: latest ? artifactKey(latest.at) : null, criteria };
}

function listed(attempt: ProofAttempt, check: string, file: string): ArtifactRecord | undefined {
  const found = attempt.checks.find((c) => c.name === check);
  return found?.artifacts?.find((a) => a.file === file);
}

/** GET /api/pipeline/proofs/artifact: the path and content type of a file the proof lists. */
export function handleProofArtifact(root: string, params: URLSearchParams): ProofArtifactFile {
  const taskId = parseTaskId(params.get('task'));
  const key = required(params.get('attempt'), 'attempt');
  const check = required(params.get('check'), 'check');
  const name = required(params.get('file'), 'file');
  const contentType = CONTENT_TYPES[path.extname(name).toLowerCase()];
  if (!contentType || safeName(name) !== name || name.includes('..')) {
    throw new HttpError(400, 'VALIDATION_ERROR', '"file" must be a png, webm or json file name');
  }
  const attempt = loadProof(root, taskId).attempts.find((a) => artifactKey(a.at) === key);
  if (!attempt || !listed(attempt, check, name)) {
    throw new HttpError(404, 'NOT_FOUND', 'The proof does not list that file');
  }
  const base = path.join(statePath(resolveState(root), 'proofArtifacts'), safeName(taskId));
  const dir = path.join(base, safeName(key), safeName(check));
  const file = path.join(dir, name);
  if (path.dirname(file) !== dir || !fs.existsSync(file)) {
    throw new HttpError(404, 'NOT_FOUND', 'The artifact file is gone');
  }
  return { file, contentType };
}

/** POST /api/pipeline/proofs/decide: the human check happens in the caller. */
export function handleProofDecide(root: string, body: Record<string, unknown>) {
  const taskId = parseTaskId(body.task);
  const criterion = required(body.criterion, 'criterion');
  const result = required(body.result, 'result');
  if (result !== 'pass' && result !== 'fail') {
    throw new HttpError(400, 'VALIDATION_ERROR', '"result" must be pass or fail');
  }
  const note = typeof body.note === 'string' ? body.note.slice(0, MAX_NOTE) : undefined;
  liveTask(root, taskId);
  const res = addVerdict({ dir: root, taskId, result, criterion, note });
  if (!res.ok) throw new HttpError(400, 'DECISION_REFUSED', res.reason);
  return { ok: true, task: taskId, criterion, result, message: `${criterion} marked ${result}.` };
}
