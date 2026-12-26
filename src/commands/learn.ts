import fs from 'node:fs';
import { loadRuleEngine } from '../modules/guards/index.js';
import { settingsWrite } from '../modules/settings/index.js';
import { isSecretPath } from '../modules/state/index.js';
import path from 'node:path';
import pc from 'picocolors';
import {
  lessonRequest, proposeLesson, proposeRule, readExplainArg, recordExplanation,
} from '../modules/app/index.js';
import { resolveMainRoot } from '../core/root-resolver.js';
import { confirm, isInteractive, refuseHeadless, PROPOSE_NOTE, REVIEW_HINT } from '../core/human-gate.js';
import { activeDelegation, approvalBaseline, baselineReader } from '../modules/governance/index.js';
import { resolvePerson } from '../core/identity.js';
import { patternExists, retireCandidates, UNKNOWN_BASELINE } from '../modules/learning/index.js';
import {
  LEARNING_STATUSES,
  decideLearning,
  listLearnings,
  loadLearnings,
  lessonContent,
  stampLearningReview,
  type Learning,
  type LearningDecision,
  type LearningStatus,
} from '../core/learnings.js';

export interface LearnProposeOptions {
  role?: string;
  files?: string;
  task?: string;
  details?: string;
  by?: string;
  rule?: string;
  explain?: string;
  json?: boolean;
}

function rootOf(targetDirArg?: string): string {
  return resolveMainRoot(path.resolve(targetDirArg || process.cwd()));
}

function fail(message: string): void {
  console.error(pc.red(`✖ ${message}`));
  process.exitCode = 1;
}

function headline(item: Learning): string {
  return `${pc.bold(item.id)} ${pc.dim(`[${item.status}]`)} ${item.insight}`;
}

/** Everything a worker would receive, so the human approves exactly that. */
function fullText(item: Learning): string[] {
  const lines = [headline(item)];
  if (item.details) lines.push(...item.details.split('\n').map((l) => pc.white(`    ${l}`)));
  if (item.rule) {
    lines.push(JSON.stringify({ rule: item.rule.rule, examples: item.rule.examples }, null, 2));
    const tasks = new Set(item.evidence?.map((entry) => entry.taskId));
    lines.push('Evidence tasks: ' + ([...tasks].join(', ') || 'none'));
  }
  const scope = [
    item.role ? `role ${item.role}` : 'every role',
    item.files?.length ? `files ${item.files.join(', ')}` : 'any file',
  ];
  lines.push(pc.dim(`    for ${scope.join('; ')}${item.proposedBy ? `; proposed by ${item.proposedBy}` : ''}`));
  if (item.decidedBy) lines.push(pc.dim(`    decided by ${item.decidedBy}`));
  return lines;
}

function readDraft(value: string): unknown {
  if (value.trimStart().startsWith('{')) return JSON.parse(value);
  const file = path.resolve(value);
  const real = fs.realpathSync(file);
  for (const name of [file, real]) {
    const slashed = name.replaceAll('\\', '/');
    if (isSecretPath(slashed) || /\/(?:\.env[^/]*|\.nativ\/[^/]*\.local\.json)$/i.test(slashed)) {
      throw new Error('Secret file');
    }
  }
  const stat = fs.statSync(real);
  if (!stat.isFile() || stat.size > 256 * 1024) throw new Error('Invalid file');
  return JSON.parse(fs.readFileSync(real, 'utf8'));
}

export async function runLearnPropose(insight: string, targetDirArg?: string, options: LearnProposeOptions = {}) {
  const explain = readExplainArg(options.explain);
  if (explain.error) return fail(explain.error);
  let raw: unknown;
  if (options.rule !== undefined) {
    try {
      raw = readDraft(options.rule);
    } catch {
      return fail('Use --rule with JSON or a non-secret JSON file up to 256 KB.');
    }
  }
  const res = options.rule !== undefined ? await proposeRule({
    dir: targetDirArg, insight, raw, taskId: options.task, proposedBy: options.by ?? process.env.NATIV_ROLE,
  }) : proposeLesson({
    dir: targetDirArg,
    insight,
    details: options.details,
    role: options.role,
    files: options.files?.split(','),
    taskId: options.task,
    proposedBy: options.by ?? process.env.NATIV_ROLE,
  });
  if (!res.ok) {
    fail(res.reason);
    return;
  }
  const item = res.learning;
  const explainNote = recordExplanation(rootOf(targetDirArg), lessonRequest(item), explain.explanation);
  if (explainNote) console.error(pc.yellow(explainNote));
  if (options.json) {
    console.log(JSON.stringify(item, null, 2));
    return;
  }
  console.log(pc.green('\n✔ Proposed'));
  for (const line of fullText(item)) console.log(`  ${line}`);
  const note = item.rule ? 'Only the owner can turn this rule on in a terminal.' : PROPOSE_NOTE;
  console.log(pc.dim(`  ${note}\n`));
}

/** The PM (NATIV_ROLE=pm) may decide a lesson without a terminal while the owner delegation is active. */
function pmUnderDelegation(root: string) {
  if (process.env.NATIV_ROLE?.trim() !== 'pm') return null;
  const delegation = activeDelegation(root, 'lesson');
  if (!delegation) return null;
  return {
    kind: 'agent', role: 'pm', provider: 'delegation', model: 'pm', delegationId: delegation.id,
  } as const;
}

export async function runLearnDecide(
  id: string,
  decision: LearningDecision,
  targetDirArg?: string,
  options: { note?: string; yes?: boolean } = {},
) {
  const command = `nativ learn ${decision === 'approved' ? 'approve' : 'reject'}`;
  const root = rootOf(targetDirArg);
  const delegated = isInteractive() ? null : pmUnderDelegation(root);
  if (!delegated && refuseHeadless(command, REVIEW_HINT)) return;
  const current = loadLearnings(root).learnings.find((l) => l.id === id);
  if (!current) {
    fail(`No learning ${id}.`);
    return;
  }
  console.log('');
  for (const line of fullText(current)) console.log(`  ${line}`);
  if (current.rule && decision === 'approved') {
    if (delegated || !isInteractive() || process.env.NATIV_ROLE?.trim()) {
      return fail(id + ' adds a check the gate enforces, so only the owner approves it, in a terminal.');
    }
    const engine = await loadRuleEngine();
    const { rule, examples } = current.rule;
    const { except, ...fields } = rule;
    const raw = { rule: except.length ? rule : fields, examples };
    const checked = engine.checkRuleDraft(raw, rule.id, () => engine.readContractFacts(root));
    if (!checked.ok) return fail(checked.reason);
    const report = engine.runProjectRules(root, { rules: [checked.draft.rule], entries: [] });
    console.log('  Findings in this project today: ' + report?.open.length);
  }
  const verb = decision === 'approved' ? 'Approve' : 'Reject';
  if (!delegated && !options.yes && !(await confirm(`\n  ${verb} ${id}? [y/N] `))) {
    console.log(pc.dim('  Nothing changed.\n'));
    return;
  }
  let result: Learning | string;
  try {
    if (delegated && current.review?.held) stampLearningReview(root, id, { ...current.review, held: undefined });
    const name = delegated ? undefined : resolvePerson(root);
    const baseline = decision === 'approved'
      ? approvalBaseline(current, baselineReader(root))
      : UNKNOWN_BASELINE;
    result = delegated
      ? decideLearning(root, id, decision, options.note, lessonContent(current), undefined, delegated, baseline)
      : decideLearning(root, id, decision, options.note, lessonContent(current), name,
        current.rule ? { kind: 'person', via: 'cli', name } : undefined, baseline);
  } catch (err: any) {
    fail(err.message);
    return;
  }
  if (typeof result === 'string') {
    fail(result);
    return;
  }
  if (result.rule && decision === 'approved') {
    const { id, mode } = result.rule.rule;
    const config = settingsWrite.projectConfigPath(root);
    console.log(pc.green(`${id} is on in ${mode} mode. Change it under rules in ${config}.`));
    return;
  }
  const after = decision === 'approved'
    ? 'Workers whose task matches its scope will now see it.'
    : 'It stays on record.';
  console.log(pc.green(`\n✔ ${headline(result)}`));
  console.log(pc.dim(`  ${after}\n`));
}

/** Owner only. Retiring is not in the review digest, so it has no digest undo. */
export async function runLearnRetire(id: string, targetDirArg?: string, options: { note?: string } = {}) {
  if (refuseHeadless('nativ learn retire', REVIEW_HINT)) return;
  const root = rootOf(targetDirArg);
  const current = loadLearnings(root).learnings.find((l) => l.id === id);
  if (!current) {
    fail(`No learning ${id}.`);
    return;
  }
  if (current.status !== 'approved') {
    fail(`${id} is ${current.status}; only an approved lesson can be retired.`);
    return;
  }
  let result: Learning | string;
  try {
    result = decideLearning(root, id, 'retired', options.note, lessonContent(current), resolvePerson(root));
  } catch (err: any) {
    fail(err.message);
    return;
  }
  if (typeof result === 'string') {
    fail(result);
    return;
  }
  console.log(pc.green(`\n✔ ${headline(result)}`));
  console.log(pc.dim('  Tasks no longer carry it; it stays listed. No digest undo: approve it again to restore.\n'));
}

export async function runLearnList(
  targetDirArg?: string,
  options: { status?: string; role?: string; json?: boolean } = {},
) {
  if (options.status && !(LEARNING_STATUSES as readonly string[]).includes(options.status)) {
    fail(`Unknown status "${options.status}". Use one of: ${LEARNING_STATUSES.join(', ')}.`);
    return;
  }
  const status = options.status as LearningStatus | undefined;
  const items = listLearnings(rootOf(targetDirArg), { status, role: options.role });
  if (options.json) {
    console.log(JSON.stringify(items, null, 2));
    return;
  }
  if (!items.length) {
    console.log(pc.dim('\nNo learnings match.\n'));
    return;
  }
  console.log('');
  for (const item of items) for (const line of fullText(item)) console.log(`  ${line}`);
  printWaiting(items);
  printRetire(rootOf(targetDirArg), items);
  console.log('');
}

function printRetire(root: string, items: Learning[]): void {
  const found = retireCandidates(items, undefined, (p) => patternExists(root, p));
  if (!found.length) return;
  console.log('');
  for (const c of found) {
    console.log(pc.yellow(`  ${c.id} may be retired (${c.reason}: ${c.detail}): nativ learn retire ${c.id}`));
  }
}

/** Unreviewed lessons wait for nativ review; held ones skip it, so only the owner can decide them. */
function printWaiting(items: Learning[]): void {
  const proposed = items.filter((i) => i.status === 'proposed');
  const waiting = proposed.filter((i) => !i.review).length;
  const held = proposed.filter((i) => i.review?.held).map((i) => `nativ learn approve ${i.id}`);
  if (waiting || held.length) console.log('');
  if (waiting) console.log(pc.yellow(`  ${waiting} waiting for review: nativ review`));
  if (held.length) console.log(pc.yellow(`  ${held.length} held for you: ${held.join('; ')}`));
}
