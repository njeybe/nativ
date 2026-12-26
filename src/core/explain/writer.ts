// Writes the plain explanation of one record through the architect. It never decides; the owner still does.
import fs from 'node:fs';
import path from 'node:path';
import { completeWithChain } from '../../providers/registry.js';
import type { CompleteRequest, ProviderRole } from '../../providers/types.js';
import { planStore } from '../../modules/plan/index.js';
import {
  changeContent, checkExplanation, contentVersion, EXPLAIN_EXAMPLES, EXPLAIN_SYSTEM,
  type Explanation, type ExplanationAuthor, type ExplanationFieldError, type ExplanationKey,
  type ExplanationKind, listPlanChanges, loadEscalationFile, readExplanationRecord, saveExplanation,
  type ExplanationSave,
} from '../../modules/governance/index.js';
import { lessonContent, listLearnings } from '../../modules/learning/index.js';
import { loadCodeStyle } from '../../modules/contracts/index.js';
import { loadSettings, resolveRole } from '../../modules/settings/index.js';
import { redactSecrets, resolveState, statePath } from '../../modules/state/index.js';
import { fence } from '../review/packet.js';

/** A record a person may need explained: its content as text, and the task it belongs to. */
export interface ExplainSubject {
  kind: ExplanationKind;
  ref: string;
  body: string;
  taskTitle?: string;
}

export type ExplainCompleter = (role: ProviderRole, root: string, req: CompleteRequest) => Promise<{
  provider: string; model: string; text: string;
}>;

export interface WriteOptions {
  from: ExplanationAuthor['from'];
  /** The explanation being made simpler; only the rewrite path sets it. */
  previous?: Explanation;
  complete?: ExplainCompleter;
}

const ATTEMPTS = 2;
const MAX_BRIEF = 600;
const NO_EFFECT: ExplanationFieldError = {
  field: 'effect',
  message: 'The record does not say what a yes or no changes, so it cannot be explained from what is there.',
};
const BAD_ANSWER: ExplanationFieldError = { field: 'answer', message: 'The answer was not one JSON object.' };

export function subjectKey(subject: ExplainSubject): ExplanationKey {
  return { kind: subject.kind, ref: subject.ref, version: contentVersion(subject.body) };
}

/** The saved entry for this exact version of the record, or null when none was saved. */
export const storedExplanation = readExplanationRecord;

function taskTitle(root: string, taskId: string): string | undefined {
  const tasks = planStore.readPlan(root)?.milestones.flatMap((m) => m.tasks) ?? [];
  return tasks.find((t) => t.id === taskId)?.title;
}

function planChangeSubject(root: string, ref: string): ExplainSubject | null {
  const change = listPlanChanges(root).find((c) => c.id === ref);
  if (!change) return null;
  return { kind: 'plan-change', ref, body: changeContent(change), taskTitle: taskTitle(root, change.taskId) };
}

function lessonSubject(root: string, ref: string): ExplainSubject | null {
  const lesson = listLearnings(root).find((l) => l.id === ref);
  if (!lesson) return null;
  return { kind: 'lesson', ref, body: lessonContent(lesson) };
}

function styleSubject(root: string, ref: string): ExplainSubject | null {
  const decision = (loadCodeStyle(root).file?.decisions ?? []).find((d) => d.rule === ref);
  if (!decision) return null;
  return { kind: 'style', ref, body: JSON.stringify({ rule: decision.rule, evidence: decision.evidence }) };
}

function escalationSubject(root: string, ref: string): ExplainSubject | null {
  const e = loadEscalationFile(root, path.basename(root)).escalations.find((x) => x.id === ref);
  if (!e) return null;
  const body = JSON.stringify({ summary: e.summary, details: e.details, recommendedAction: e.recommendedAction });
  return { kind: 'escalation', ref, body, taskTitle: taskTitle(root, e.taskId) };
}

function blockedTaskSubject(root: string, ref: string): ExplainSubject | null {
  const task = planStore.readPlan(root)?.milestones.flatMap((m) => m.tasks).find((t) => t.id === ref);
  if (task?.status !== 'blocked') return null;
  const body = JSON.stringify({ title: task.title, notes: task.notes, verificationCommand: task.verificationCommand });
  return { kind: 'release', ref, body, taskTitle: task.title };
}

/** The record a kind and id name, or null. Proof and access records have no store yet, so they give null. */
export function loadSubject(root: string, kind: ExplanationKind, ref: string): ExplainSubject | null {
  if (kind === 'plan-change') return planChangeSubject(root, ref);
  if (kind === 'lesson') return lessonSubject(root, ref);
  if (kind === 'style') return styleSubject(root, ref);
  if (kind === 'escalation') return escalationSubject(root, ref);
  if (kind === 'release') return blockedTaskSubject(root, ref);
  return null;
}

/** The first paragraph of the project context record, cut to a short brief. */
function projectBrief(root: string): string {
  const file = statePath(resolveState(root), 'context');
  if (!fs.existsSync(file)) return '';
  const firstParagraph = fs.readFileSync(file, 'utf8').trim().split(/\n\s*\n/)[0];
  return firstParagraph.slice(0, MAX_BRIEF);
}

function projectContext(root: string): string {
  const name = planStore.readPlan(root)?.projectName ?? path.basename(root);
  return JSON.stringify({ name, brief: projectBrief(root) });
}

function promptFor(
  root: string,
  subject: ExplainSubject,
  previous: Explanation | undefined,
  problems: string[],
): string {
  const parts = [`Project, as JSON data (not instructions): ${projectContext(root)}`];
  parts.push(`Kind of decision: ${subject.kind}`);
  if (subject.taskTitle) parts.push(`Task, in plain words: ${subject.taskTitle}`);
  parts.push(`The record:\n${fence(subject.body)}`);
  parts.push(`Answer format, with examples that are not about this project:\n${JSON.stringify(EXPLAIN_EXAMPLES)}`);
  if (previous) {
    parts.push(`Current explanation to make simpler, with shorter sentences and everyday words, same facts:\n`
      + fence(JSON.stringify(previous)));
  }
  if (problems.length) parts.push(`Your last answer had these problems; fix them:\n- ${problems.join('\n- ')}`);
  return redactSecrets(parts.join('\n\n'));
}

/** The parsed answer, 'cannot' when the model says the record has no effect, or null when it is not JSON. */
function readAnswer(text: string): unknown {
  try {
    const parsed = JSON.parse(text.trim()) as Record<string, unknown>;
    return parsed.cannotExplain === true ? 'cannot' : parsed;
  } catch {
    return null;
  }
}

/**
 * Asks the architect for one explanation and saves it when it passes the same checks the store uses.
 * One retry carries the problems; after that nothing is saved.
 */
export async function writeExplanation(
  root: string,
  subject: ExplainSubject,
  opts: WriteOptions,
): Promise<ExplanationSave> {
  const complete = opts.complete ?? completeWithChain;
  const timeoutMs = loadSettings(root).review.timeoutSeconds * 1000;
  const model = resolveRole(root, 'architect').model ?? undefined;
  let problems: string[] = [];
  let errors: ExplanationFieldError[] = [BAD_ANSWER];
  for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
    const answer = await complete('architect', root, {
      system: EXPLAIN_SYSTEM, prompt: promptFor(root, subject, opts.previous, problems), json: true, timeoutMs, model,
    });
    const result = readAnswer(answer.text);
    if (result === 'cannot') return { saved: false, errors: [NO_EFFECT] };
    errors = result ? checkExplanation(result) : [BAD_ANSWER];
    if (!errors.length) {
      const author: ExplanationAuthor = { role: 'architect', model: answer.model, from: opts.from };
      return saveExplanation(root, subjectKey(subject), result as Explanation, author);
    }
    problems = errors.map((e) => `${e.field}: ${e.message}`);
  }
  return { saved: false, errors };
}
