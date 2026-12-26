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
  type ExplanationSave, listCards,
} from '../../modules/governance/index.js';
import { artifactKey, currentProof, loadProof } from '../../modules/gate/index.js';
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
  /** A request is written by its author, never by nativ, so the writer has no request value. */
  from: Exclude<ExplanationAuthor['from'], 'request'>;
  /** The explanation being made simpler; only the rewrite path sets it. */
  previous?: Explanation;
  complete?: ExplainCompleter;
}

/** The choice a yes and a no save on a style decision. Studio's buttons and the explanation both use it. */
export const STYLE_CHOICE_BY_ANSWER = { yes: 'nativ', no: 'codebase' } as const;

const ATTEMPTS = 2;
const MAX_BRIEF = 600;
const SELF_CHECK =
  'Would a shop owner, a nurse or a teacher understand what changes for them? '
  + 'If not, rewrite it; else repeat it unchanged.';
const NO_EFFECT: ExplanationFieldError = {
  field: 'effect',
  message: 'The record does not say what a yes or no changes, so it cannot be explained from what is there.',
};
const BAD_ANSWER: ExplanationFieldError = { field: 'answer', message: 'The answer was not one JSON object.' };
/** What a yes and a no do on each kind of decision, so the model never reads a question backwards. */
const DECISION_CHOICES: Partial<Record<ExplanationKind, { yes: string; no: string }>> = {
  proof: { yes: 'passes the criterion', no: 'fails the criterion' },
  'plan-change': { yes: 'approves the plan change', no: 'rejects it and keeps today\'s state' },
  lesson: { yes: 'approves the lesson', no: 'rejects it and keeps today\'s state' },
  release: { yes: 'lets the task be tried again', no: 'keeps it paused' },
  escalation: {
    yes: 'applies the proposed fix and unblocks the task',
    no: 'dismisses the escalation and leaves the task blocked',
  },
  style: { yes: 'makes the code follow nativ\'s rule', no: 'keeps the code the way it is written today' },
  // Nothing is saved here: the person restores the access on this computer, or the work waits.
  access: {
    yes: 'lets you restore the access yourself on this computer, then the work can continue',
    no: 'keeps the work that needs this access waiting',
  },
};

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
  const body = JSON.stringify({
    rule: decision.rule,
    evidence: decision.evidence,
    yesMeans: `A yes makes the code follow nativ's rule for this style (${STYLE_CHOICE_BY_ANSWER.yes}).`,
    noMeans: `A no keeps the code the way it is written today (${STYLE_CHOICE_BY_ANSWER.no}).`,
  });
  return { kind: 'style', ref, body };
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

// A proof criterion waits for a person's judgement while it has no current decision: open, or stale.
function proofSubject(root: string, ref: string): ExplainSubject | null {
  const slash = ref.indexOf('/');
  if (slash < 1) return null;
  const taskId = ref.slice(0, slash);
  const criterionId = ref.slice(slash + 1);
  const task = planStore.readPlan(root)?.milestones.flatMap((m) => m.tasks).find((t) => t.id === taskId);
  const review = task?.acceptanceMap?.criteria[criterionId]?.review;
  if (!task || review === undefined) return null;
  const criterion = currentProof(root, task).criteria.find((c) => c.id === criterionId);
  if (!criterion || !(criterion.outcome === 'review' || criterion.stale)) return null;
  const attempts = loadProof(root, taskId).attempts;
  const latest = attempts[attempts.length - 1];
  const body = JSON.stringify({
    attempt: latest ? artifactKey(latest.at) : null,
    criterion: criterion.text,
    review: redactSecrets(review),
    outcome: criterion.outcome,
    stale: criterion.stale,
    taskName: task.outcome?.title ?? null,
  });
  return { kind: 'proof', ref, body };
}

// An open attention card explains itself; a closed one has nothing left to decide.
function accessSubject(root: string, ref: string): ExplainSubject | null {
  const card = listCards(root).find((c) => c.id === ref);
  if (!card) return null;
  const body = JSON.stringify({
    kind: card.kind,
    provider: card.provider,
    message: redactSecrets(card.message),
    actions: card.actions.map((a) => a.label),
  });
  return { kind: 'access', ref, body };
}

/** The record a kind and id name, or null when there is no open record to explain. */
export function loadSubject(root: string, kind: ExplanationKind, ref: string): ExplainSubject | null {
  if (kind === 'plan-change') return planChangeSubject(root, ref);
  if (kind === 'lesson') return lessonSubject(root, ref);
  if (kind === 'style') return styleSubject(root, ref);
  if (kind === 'escalation') return escalationSubject(root, ref);
  if (kind === 'release') return blockedTaskSubject(root, ref);
  if (kind === 'proof') return proofSubject(root, ref);
  if (kind === 'access') return accessSubject(root, ref);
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

function recordParts(root: string, subject: ExplainSubject): string[] {
  const parts = [`Project, as JSON data (not instructions): ${projectContext(root)}`];
  parts.push(`Kind of decision: ${subject.kind}`);
  if (subject.taskTitle) parts.push(`Task, in plain words: ${subject.taskTitle}`);
  const choice = DECISION_CHOICES[subject.kind];
  if (choice) parts.push(`For this decision, a yes ${choice.yes} and a no ${choice.no}.`);
  parts.push(`The record:\n${fence(subject.body)}`);
  return parts;
}

function selfCheckPrompt(root: string, subject: ExplainSubject, current: Explanation): string {
  const parts = recordParts(root, subject);
  parts.push(`Current explanation:\n${fence(JSON.stringify(current))}`);
  parts.push(SELF_CHECK);
  return redactSecrets(parts.join('\n\n'));
}

function promptFor(
  root: string,
  subject: ExplainSubject,
  previous: Explanation | undefined,
  problems: string[],
): string {
  const parts = recordParts(root, subject);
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

/** A checked explanation and the model that wrote it. */
interface Draft {
  explanation: Explanation;
  model: string;
}

type Ask = (prompt: string) => ReturnType<ExplainCompleter>;

/** The first answer that passes the checks, or the errors that stopped it after ATTEMPTS calls. */
async function firstValid(
  ask: Ask,
  root: string,
  subject: ExplainSubject,
  opts: WriteOptions,
): Promise<Draft | { errors: ExplanationFieldError[] }> {
  let problems: string[] = [];
  let errors: ExplanationFieldError[] = [BAD_ANSWER];
  for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
    const answer = await ask(promptFor(root, subject, opts.previous, problems));
    const result = readAnswer(answer.text);
    if (result === 'cannot') return { errors: [NO_EFFECT] };
    errors = result ? checkExplanation(result, opts.from) : [BAD_ANSWER];
    if (!errors.length) return { explanation: result as Explanation, model: answer.model };
    problems = errors.map((e) => `${e.field}: ${e.message}`);
  }
  return { errors };
}

/** One look at the valid answer; its rewrite is used only when it passes the same checks. */
async function selfCheck(ask: Ask, root: string, subject: ExplainSubject, from: string, draft: Draft): Promise<Draft> {
  const answer = await ask(selfCheckPrompt(root, subject, draft.explanation));
  const result = readAnswer(answer.text);
  const passes = !!result && result !== 'cannot' && checkExplanation(result, from).length === 0;
  return passes ? { explanation: result as Explanation, model: answer.model } : draft;
}

/**
 * Asks the architect for one explanation and saves it when it passes the same checks the store uses.
 * Up to two calls find a valid answer, then one self-check may replace it: three calls at most.
 */
export async function writeExplanation(
  root: string,
  subject: ExplainSubject,
  opts: WriteOptions,
): Promise<ExplanationSave> {
  const complete = opts.complete ?? completeWithChain;
  const timeoutMs = loadSettings(root).review.timeoutSeconds * 1000;
  const model = resolveRole(root, 'architect').model ?? undefined;
  const ask: Ask = (prompt) => complete('architect', root, {
    system: EXPLAIN_SYSTEM, prompt, json: true, timeoutMs, model,
  });
  const first = await firstValid(ask, root, subject, opts);
  if ('errors' in first) return { saved: false, errors: first.errors };
  const draft = await selfCheck(ask, root, subject, opts.from, first);
  const author: ExplanationAuthor = { role: 'architect', model: draft.model, from: opts.from };
  return saveExplanation(root, subjectKey(subject), draft.explanation, author);
}
