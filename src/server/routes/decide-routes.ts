import { resolvePerson } from '../../core/identity.js';
import type { Decider } from '../../core/decider.js';
import { decideLearning, lessonContent, listLearnings } from '../../core/learnings.js';
import { baselineReader } from '../../modules/governance/index.js';
import { UNKNOWN_BASELINE } from '../../modules/learning/index.js';
import { decideStyleRule } from '../../core/style/style-store.js';
import { decidePlanChange, isRefusal, proposePlanChange } from '../../core/plan-changes.js';
import { humanOnlyRelease, resetAttempts } from '../../core/attempts.js';
import { HttpError } from '../http-utils.js';

const MAX_NOTE = 500;

function required(value: unknown, field: string): string {
  if (typeof value !== 'string' || !value.trim()) {
    throw new HttpError(400, 'VALIDATION_ERROR', `"${field}" is required`);
  }
  return value.trim();
}

function studioPerson(root: string): Decider {
  return { kind: 'person', name: resolvePerson(root), via: 'studio' };
}

/** GET /api/pipeline/learnings: each lesson with the content stamp a decision must echo. */
export function handleLearnings(root: string, params: URLSearchParams) {
  const status = params.get('status') ?? undefined;
  if (status && !['proposed', 'approved', 'rejected'].includes(status)) {
    throw new HttpError(400, 'VALIDATION_ERROR', '"status" must be proposed, approved or rejected');
  }
  const learnings = listLearnings(root, { status: status as 'proposed' | undefined });
  return { ok: true, learnings: learnings.map((l) => ({ ...l, seen: lessonContent(l) })) };
}

/** POST /api/pipeline/learnings/decide: the key check happens in the caller. */
export function handleLearningDecide(root: string, body: Record<string, unknown>) {
  const id = required(body.id, 'id');
  const word = required(body.decision, 'decision');
  if (word !== 'approve' && word !== 'reject') {
    throw new HttpError(400, 'VALIDATION_ERROR', '"decision" must be approve or reject');
  }
  const seen = required(body.seen, 'seen');
  const note = typeof body.note === 'string' ? body.note.slice(0, MAX_NOTE) : undefined;
  const status = word === 'approve' ? 'approved' : 'rejected';
  const lesson = listLearnings(root).find((l) => l.id === id);
  const baseline = status === 'approved' && lesson && !lesson.rule
    ? baselineReader(root)(lesson, new Date().toISOString())
    : UNKNOWN_BASELINE;
  const result = decideLearning(root, id, status, note, seen, undefined, studioPerson(root), baseline);
  if (typeof result === 'string') throw new HttpError(400, 'DECISION_REFUSED', result);
  return { ok: true, learning: result, message: `${id} ${status}.` };
}

/** POST /api/pipeline/style/decide: the key check happens in the caller. */
export function handleStyleDecide(root: string, body: Record<string, unknown>) {
  const rule = required(body.rule, 'rule');
  const follow = required(body.follow, 'follow');
  try {
    const file = decideStyleRule(root, rule, follow, studioPerson(root));
    return { ok: true, decisions: file.decisions, message: `${rule}: follow ${follow}.` };
  } catch (err) {
    throw new HttpError(400, 'DECISION_REFUSED', (err as Error).message);
  }
}

/** POST /api/pipeline/tasks/release: files a release change and approves it as the person. */
export function handleTaskRelease(root: string, body: Record<string, unknown>) {
  const taskId = required(body.taskId, 'taskId');
  const reason = typeof body.reason === 'string' && body.reason.trim()
    ? body.reason.trim() : 'Released from the Studio';
  const person = studioPerson(root);
  const proposed = proposePlanChange(root, { taskId, release: true, reason, by: 'studio' });
  if (isRefusal(proposed)) throw new HttpError(400, proposed.code, proposed.message);
  const wasLocked = humanOnlyRelease(root, taskId);
  const decided = decidePlanChange(root, proposed.id, 'approved', {
    by: person.kind === 'person' ? person.name : undefined, via: 'studio', decider: person,
  });
  if (isRefusal(decided)) throw new HttpError(400, decided.code, decided.message);
  if (wasLocked) resetAttempts(root, taskId);
  return { ok: true, change: decided, message: `${taskId} released.` };
}
