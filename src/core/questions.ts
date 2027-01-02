import fs from 'node:fs';
import { randomUUID } from 'node:crypto';
import {
  redactSecrets, resolveState, statePath, writeJsonAtomicSync,
} from '../modules/state/index.js';
import { planStore } from '../modules/plan/index.js';
import type { MasterPlanTask } from '../modules/state/index.js';

export const MAX_QUESTION_CHARS = 500;

export interface AnswerRecord {
  id: string;
  taskId: string;
  question: string;
  answer: string;
  source?: string;
  answeredAt: string;
  answeredBy: string;
}

export type QuestionResult<T> = { ok: true; value: T } | { ok: false; reason: string };

const fail = (reason: string): { ok: false; reason: string } => ({ ok: false, reason });

function answersFile(root: string): string {
  return statePath(resolveState(root), 'answers');
}

/** Past answers of one task, oldest first. */
export function readAnswers(root: string, taskId: string): AnswerRecord[] {
  const file = answersFile(root);
  if (!fs.existsSync(file)) return [];
  const all = JSON.parse(fs.readFileSync(file, 'utf8')) as AnswerRecord[];
  return all.filter((a) => a.taskId === taskId);
}

/** Stores the answer once: a retry after a failed plan save replaces the record with the same id. */
function storeAnswer(root: string, record: AnswerRecord): void {
  const file = answersFile(root);
  const all = fs.existsSync(file) ? (JSON.parse(fs.readFileSync(file, 'utf8')) as AnswerRecord[]) : [];
  writeJsonAtomicSync(file, [...all.filter((a) => a.id !== record.id), record]);
}

function questionRefusal(question: string): string | null {
  if (!question.trim()) return 'A question cannot be empty.';
  if (question.length > MAX_QUESTION_CHARS) {
    return `A question is at most ${MAX_QUESTION_CHARS} characters.`;
  }
  if (redactSecrets(question) !== question) return 'The question looks like it holds a secret.';
  return null;
}

/** Marks a task as waiting for an answer; it stays in_progress with its claim. */
export async function askQuestion(
  root: string, taskId: string, question: string, askedBy: string,
): Promise<QuestionResult<NonNullable<MasterPlanTask['pendingQuestion']>>> {
  const refusal = questionRefusal(question);
  if (refusal) return fail(refusal);
  const out = planStore.editSync(root, (plan, ctx) => {
    const task = plan.milestones.flatMap((m) => m.tasks).find((t) => t.id === taskId);
    if (!task) return ctx.abort(), fail(`Task [${taskId}] not found in the plan.`);
    const pending = { id: randomUUID(), question, askedAt: new Date().toISOString(), askedBy };
    task.pendingQuestion = pending;
    return { ok: true, value: pending } as const;
  });
  return out ?? fail('The plan cannot be read.');
}

/** Clears the pending question and stores the answer record. */
export async function answerQuestion(
  root: string, taskId: string, answer: string, source: string | undefined, answeredBy: string,
): Promise<QuestionResult<AnswerRecord>> {
  if (!answer.trim()) return fail('An answer cannot be empty.');
  const out = planStore.editSync(root, (plan, ctx) => {
    const task = plan.milestones.flatMap((m) => m.tasks).find((t) => t.id === taskId);
    if (!task) return ctx.abort(), fail(`Task [${taskId}] not found in the plan.`);
    const pending = task.pendingQuestion;
    if (!pending) return ctx.abort(), fail(`Task [${taskId}] has no pending question.`);
    const record: AnswerRecord = {
      id: pending.id, taskId, question: pending.question, answer, source,
      answeredAt: new Date().toISOString(), answeredBy,
    };
    storeAnswer(root, record);
    delete task.pendingQuestion;
    return { ok: true, value: record } as const;
  });
  return out ?? fail('The plan cannot be read.');
}
