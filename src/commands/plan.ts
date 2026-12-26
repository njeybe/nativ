import { resolvePerson, resolveState, statePath } from '../modules/state/index.js';
import {
  parseGoals,
  readAgreement,
  readPlanWithHash,
  writeAgreement,
  type PlanGoal,
} from '../modules/governance/index.js';
import fs from 'node:fs';
import path from 'node:path';
import pc from 'picocolors';
import { resolveMainRoot } from '../core/root-resolver.js';
import { confirm, refuseHeadless, PROPOSE_NOTE, REVIEW_HINT } from '../core/human-gate.js';
import { parseJsonLoose } from '../core/enforcement.js';
import {
  PLAN_CHANGE_STATUSES,
  proposePlanChange,
  editPlanDirect,
  decidePlanChange,
  listPlanChanges,
  loadPlanChanges,
  checkPlanChange,
  buildRefactorDraft,
  changeContent,
  isRefusal,
  type PlanChange,
  type PlanChangeDecision,
  type PlanChangeStatus,
  type TaskDraft,
} from '../core/plan-changes.js';
import { checkFeatureMap, loosensFeatureMap, planStore } from '../modules/plan/index.js';
import {
  buildHotspotReport, planChangeRequest, readAcceptanceMapArg, readExplainArg, recordExplanation,
} from '../modules/app/index.js';
import type { FeatureMap } from '../modules/state/index.js';
import type { AcceptanceMap, MasterPlan } from '../scanner/types.js';

export { runPlanModules, runPlanSuggestModules } from './plan-modules.js';

export interface PlanProposeOptions {
  reason?: string;
  task?: string;
  by?: string;
  addDeps?: string;
  removeDeps?: string;
  addFiles?: string;
  retiresTests?: string;
  notes?: string;
  verifyTimeout?: number;
  verify?: string;
  release?: boolean;
  drop?: boolean;
  replacedBy?: string;
  acceptanceMap?: string;
  refactor?: string;
  files?: string;
  explain?: string;
  json?: boolean;
}

/** The refactor task the options describe, or the error that stops the proposal. */
interface RefactorPart { addTask?: TaskDraft; reason?: string; error?: string }

function rootOf(targetDirArg?: string): string {
  return resolveMainRoot(path.resolve(targetDirArg || process.cwd()));
}

function fail(message: string): void {
  console.error(pc.red(`✖ ${message}`));
  process.exitCode = 1;
}

const ids = (text?: string): string[] | undefined =>
  text ? text.split(',').map((s) => s.trim()).filter(Boolean) : undefined;

// An empty value is an explicit [] that clears the list.
const retiresOf = (text?: string): string[] | undefined =>
  text === undefined ? undefined : ids(text) ?? [];

function headline(c: PlanChange): string {
  return `${pc.bold(c.id)} ${pc.dim(`[${c.status}]`)} ${c.taskId}`;
}

function changeLines(c: PlanChange): string[] {
  const b = c.change;
  const lines: string[] = [];
  if (b.addDependencies) lines.push(`add dependencies ${b.addDependencies.join(', ')}`);
  if (b.removeDependencies) lines.push(`remove dependencies ${b.removeDependencies.join(', ')}`);
  if (b.addTargetFiles) lines.push(`add target files ${b.addTargetFiles.join(', ')}`);
  if (b.retiresTests) lines.push(`retires tests ${b.retiresTests.join(', ') || '(none)'}`);
  if (b.skills) lines.push(`skills become ${b.skills.join(', ') || '(none)'}`);
  if (b.release) lines.push('release: blocked to pending');
  if (b.notes !== undefined) lines.push(`notes become: ${b.notes}`);
  if (b.changeKind) lines.push(`change kind becomes ${b.changeKind}`);
  if (b.acceptanceMap) {
    const { checks, criteria } = b.acceptanceMap;
    const counts = `${Object.keys(checks).length} checks, ${Object.keys(criteria).length} criteria`;
    lines.push(`acceptance map replaced (${counts})`);
  }
  if (b.verifyTimeoutMs !== undefined) lines.push(`gate time limit becomes ${b.verifyTimeoutMs} ms`);
  if (b.verificationCommand !== undefined) lines.push(`verify command becomes: ${b.verificationCommand}`);
  if (b.drop) {
    const to = b.drop.replacedBy ? `, replaced by ${b.drop.replacedBy}` : '';
    lines.push(`drop the task (${b.drop.reason}${to})`);
  }
  if (b.addTask) lines.push(`add task: ${b.addTask.title}`);
  return lines;
}

/** The map from the option; undefined when it is not given or was refused (already reported). */
function mapOf(text?: string): AcceptanceMap | undefined | null {
  if (text === undefined) return undefined;
  const arg = readAcceptanceMapArg(text);
  if ('error' in arg) {
    fail(arg.error);
    return null;
  }
  return arg.map;
}

function readPlan(root: string): MasterPlan | null {
  try {
    const plan = parseJsonLoose<MasterPlan>(fs.readFileSync(statePath(resolveState(root), 'plan'), 'utf8'));
    return plan && Array.isArray(plan.milestones) ? plan : null;
  } catch {
    return null;
  }
}

/** A fresh check of a proposed change against the live plan. */
function effectLines(root: string, c: PlanChange): string[] {
  if (c.status !== 'proposed') {
    const added = c.effects?.addedTaskId ? [`added as ${c.effects.addedTaskId}`] : [];
    return [...added, ...(c.effects?.rewired.map((r) => `${r.taskId} now depends on ${r.to}`) ?? [])];
  }
  const plan = readPlan(root);
  if (!plan) return [pc.red('the plan cannot be read')];
  const verdict = checkPlanChange(plan, c.taskId, c.change);
  if (typeof verdict === 'string') return [pc.red(`would be refused now: ${verdict}`)];
  const lines = [pc.green('passes the checks on the live plan')];
  const files = c.change.addTargetFiles;
  if (files) lines.push(`${c.taskId} may then change ${files.join(', ')}`);
  for (const r of verdict.rewired) lines.push(`${r.taskId} depends on ${r.to} instead of ${r.from}`);
  return lines;
}

function fullText(root: string, c: PlanChange): string[] {
  const lines = [headline(c)];
  for (const l of changeLines(c)) lines.push(`    ${l}`);
  lines.push(pc.white(`    why: ${c.reason}`));
  const who = c.proposedBy ? `proposed by ${c.proposedBy}` : '';
  const from = c.fromTask ? `${who ? '; ' : ''}raised in ${c.fromTask}` : '';
  if (who || from) lines.push(pc.dim(`    ${who}${from}`));
  for (const l of effectLines(root, c)) lines.push(`    ${l}`);
  if (c.decidedBy) lines.push(pc.dim(`    decided by ${c.decidedBy}${c.decidedVia ? ` via ${c.decidedVia}` : ''}`));
  return lines;
}

/** The refactor task for --refactor, built from the file's hotspot facts; {} without the option. */
function refactorPart(root: string, options: PlanProposeOptions): RefactorPart {
  if (options.refactor === undefined) {
    return options.files === undefined ? {} : { error: '--files only goes with --refactor.' };
  }
  const report = buildHotspotReport(root, { now: new Date() });
  if ('error' in report) return { error: report.error };
  const facts = report.report.hotspots.find((h) => h.path === options.refactor);
  const built = buildRefactorDraft(root, {
    file: options.refactor, files: ids(options.files), verify: options.verify, facts, reason: options.reason,
  });
  return 'error' in built ? { error: built.error } : { addTask: built.draft, reason: built.reason };
}

export async function runPlanPropose(
  taskId: string | undefined, targetDirArg?: string, options: PlanProposeOptions = {},
) {
  const root = rootOf(targetDirArg);
  const explain = readExplainArg(options.explain);
  if (explain.error) return fail(explain.error);
  const acceptanceMap = mapOf(options.acceptanceMap);
  if (acceptanceMap === null) return;
  const refactor = refactorPart(root, options);
  if (refactor.error) {
    fail(refactor.error);
    return;
  }
  const result = proposePlanChange(root, {
    taskId: taskId ?? '',
    addTask: refactor.addTask,
    addDependencies: ids(options.addDeps),
    removeDependencies: ids(options.removeDeps),
    addTargetFiles: ids(options.addFiles),
    retiresTests: retiresOf(options.retiresTests),
    notes: options.notes,
    verifyTimeoutMs: options.verifyTimeout,
    verificationCommand: refactor.addTask ? undefined : options.verify,
    acceptanceMap,
    release: options.release,
    drop: options.drop ? { reason: options.reason, replacedBy: options.replacedBy } : undefined,
    reason: options.reason ?? refactor.reason ?? '',
    fromTask: options.task,
    by: options.by,
  });
  if (isRefusal(result)) {
    fail(result.message);
    return;
  }
  const note = recordExplanation(root, planChangeRequest(result), explain.explanation);
  if (note) console.error(pc.yellow(note));
  if (options.json) {
    console.log(JSON.stringify(result, null, 2));
    return;
  }
  console.log(pc.green('\n✔ Proposed'));
  for (const line of fullText(root, result)) console.log(`  ${line}`);
  console.log(pc.dim(`  ${PROPOSE_NOTE}\n`));
}

export async function runPlanDecide(
  id: string,
  decision: PlanChangeDecision,
  targetDirArg?: string,
  options: { note?: string; yes?: boolean } = {},
) {
  const command = `nativ plan ${decision === 'approved' ? 'approve' : 'reject'}`;
  if (refuseHeadless(command, REVIEW_HINT)) return;
  const root = rootOf(targetDirArg);
  const current = loadPlanChanges(root).changes.find((c) => c.id === id);
  if (!current) {
    fail(`No plan change ${id}.`);
    return;
  }
  console.log('');
  for (const line of fullText(root, current)) console.log(`  ${line}`);
  const verb = decision === 'approved' ? 'Approve' : 'Reject';
  if (!options.yes && !(await confirm(`\n  ${verb} ${id}? [y/N] `))) {
    console.log(pc.dim('  Nothing changed.\n'));
    return;
  }
  const result = decidePlanChange(root, id, decision, {
    note: options.note, seen: changeContent(current), via: 'cli',
  });
  if (isRefusal(result)) {
    fail(result.message);
    return;
  }
  const after = decision === 'approved' ? 'The plan has been changed.' : 'The plan is untouched.';
  console.log(pc.green(`\n✔ ${headline(result)}`));
  console.log(pc.dim(`  ${after}\n`));
}

export async function runPlanList(
  targetDirArg?: string,
  options: { status?: string; task?: string; json?: boolean } = {},
) {
  if (options.status && !(PLAN_CHANGE_STATUSES as readonly string[]).includes(options.status)) {
    fail(`Unknown status "${options.status}". Use one of: ${PLAN_CHANGE_STATUSES.join(', ')}.`);
    return;
  }
  const root = rootOf(targetDirArg);
  const status = options.status as PlanChangeStatus | undefined;
  const items = listPlanChanges(root, { status, taskId: options.task });
  if (options.json) {
    console.log(JSON.stringify(items, null, 2));
    return;
  }
  if (!items.length) {
    console.log(pc.dim('\nNo plan changes match.\n'));
    return;
  }
  console.log('');
  for (const item of items) for (const line of fullText(root, item)) console.log(`  ${line}`);
  printWaiting(items);
  console.log('');
}

/** Unreviewed changes wait for nativ review; held ones skip it, so only the owner can decide them. */
function printWaiting(items: PlanChange[]): void {
  const proposed = items.filter((i) => i.status === 'proposed');
  const waiting = proposed.filter((i) => !i.review).length;
  const heldItems = proposed.filter((i) => i.review?.held);
  const held = heldItems.map((i) => `nativ plan approve ${i.id}`);
  if (waiting || held.length) console.log('');
  if (waiting) console.log(pc.yellow(`  ${waiting} waiting for review: nativ review`));
  if (held.length) console.log(pc.yellow(`  ${held.length} held for you: ${held.join('; ')}`));
  for (const i of heldItems) if (i.review?.note) console.log(pc.yellow(`    ${i.id}: ${i.review.note}`));
}

export interface PlanAgreeOptions {
  milestone?: string;
  yes?: boolean;
  goal?: string[];
}

/** The goals to store: the new --goal values, else the ones already agreed; null on a bad value. */
function pickGoals(root: string, values?: string[]): PlanGoal[] | null {
  if (!values?.length) return readAgreement(root)?.goals ?? [];
  try {
    return parseGoals(values);
  } catch (error) {
    fail((error as Error).message);
    return null;
  }
}

/** The open milestones to agree: all of them, or the named ones; null after a refusal. */
function pickMilestones(plan: MasterPlan, wanted?: string): MasterPlan['milestones'] | null {
  const open = plan.milestones.filter((m) => !m.archived);
  const named = ids(wanted);
  if (!named) return open;
  const unknown = named.filter((id) => !open.some((m) => m.id === id));
  if (unknown.length) {
    fail(`Unknown or archived milestone: ${unknown.join(', ')}.`);
    return null;
  }
  return open.filter((m) => named.includes(m.id));
}

export async function runPlanAgree(targetDirArg?: string, options: PlanAgreeOptions = {}) {
  if (refuseHeadless('nativ plan agree', 'Ask the owner to run it in a terminal.')) return;
  const root = rootOf(targetDirArg);
  const read = readPlanWithHash(root);
  if (!read) {
    fail('The plan cannot be read.');
    return;
  }
  const chosen = pickMilestones(read.plan, options.milestone);
  if (!chosen) return;
  if (!chosen.length) {
    fail('There is no open milestone to agree.');
    return;
  }
  const goals = pickGoals(root, options.goal);
  if (!goals) return;
  console.log(`\n  Agree milestones: ${chosen.map((m) => m.id).join(', ')}`);
  if (!options.yes && !(await confirm('\n  Agree this plan? [y/N] '))) {
    console.log(pc.dim('  Nothing changed.\n'));
    return;
  }
  const taskIds: Record<string, string[]> = {};
  for (const m of chosen) taskIds[m.id] = m.tasks.map((t) => t.id);
  writeAgreement(root, {
    planHash: read.hash,
    milestoneIds: chosen.map((m) => m.id),
    taskIds,
    goals,
    at: new Date().toISOString(),
    by: resolvePerson(root) ?? null,
  });
  console.log(pc.green('\n✔ Plan agreed\n'));
}

export interface PlanFeaturesOptions {
  yes?: boolean;
  json?: boolean;
}

function readFeatureFile(file: string): unknown {
  try {
    return parseJsonLoose(fs.readFileSync(path.resolve(file), 'utf8'));
  } catch (error) {
    fail(`The feature map file cannot be read: ${(error as Error).message}`);
    return null;
  }
}

export async function runPlanFeatures(file: string, targetDirArg?: string, options: PlanFeaturesOptions = {}) {
  if (refuseHeadless('nativ plan features', 'Ask the owner to run it in a terminal.')) return;
  const root = rootOf(targetDirArg);
  const map = readFeatureFile(file);
  if (map === null) return;
  const problems = checkFeatureMap(map);
  if (problems.length) {
    fail(`The feature map is invalid:\n${problems.map((p) => `  ${p.path}: ${p.message}`).join('\n')}`);
    return;
  }
  const next = map as FeatureMap;
  const known = planStore.readPlan(root)?.featureMap?.features ?? {};
  const added = Object.keys(next.features).filter((id) => !(id in known));
  console.log(`\n  Features added: ${added.length ? added.join(', ') : 'none'}`);
  const loosened = loosensFeatureMap(planStore.readPlan(root)?.featureMap, next);
  for (const reason of loosened) console.log(pc.yellow(`  Loosens: ${reason}`));
  if (!options.yes && !(await confirm('\n  Write this feature map? [y/N] '))) {
    console.log(pc.dim('  Nothing changed.\n'));
    return;
  }
  const result = await planStore.setFeatureMap(root, next, resolvePerson(root) ?? 'owner');
  if (!result.ok) {
    fail(result.reason);
    return;
  }
  if (options.json) console.log(JSON.stringify({ added, loosened }, null, 2));
  else console.log(pc.green('\n✔ Feature map written\n'));
}

export interface PlanEditOptions {
  reason?: string;
  addDeps?: string;
  removeDeps?: string;
  setDeps?: string;
  skills?: string;
  addFiles?: string;
  retiresTests?: string;
  notes?: string;
  verifyTimeout?: number;
  verify?: string;
  change?: string;
  acceptanceMap?: string;
  release?: boolean;
  json?: boolean;
}

export async function runPlanEdit(taskId: string, targetDirArg?: string, options: PlanEditOptions = {}) {
  const root = rootOf(targetDirArg);
  const acceptanceMap = mapOf(options.acceptanceMap);
  if (acceptanceMap === null) return;
  const result = editPlanDirect(root, {
    taskId,
    addDependencies: ids(options.addDeps),
    removeDependencies: ids(options.removeDeps),
    setDependencies: options.setDeps === undefined ? undefined : ids(options.setDeps) ?? [],
    addTargetFiles: ids(options.addFiles),
    retiresTests: retiresOf(options.retiresTests),
    skills: retiresOf(options.skills),
    notes: options.notes,
    verifyTimeoutMs: options.verifyTimeout,
    verificationCommand: options.verify,
    changeKind: options.change,
    acceptanceMap,
    release: options.release,
    reason: options.reason,
  });
  if (isRefusal(result)) {
    fail(result.message);
    return;
  }
  if (options.json) {
    console.log(JSON.stringify(result, null, 2));
    return;
  }
  console.log(pc.green(`\n✔ Applied ${headline(result)}`));
  for (const line of changeLines(result)) console.log(`  ${line}`);
  console.log(pc.dim('  Recorded in the review digest; the owner can undo it.\n'));
}
