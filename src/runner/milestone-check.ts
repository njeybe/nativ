import { verifyBatch } from '../core/verifier/task-verifier.js';
import type { BatchVerificationResult } from '../core/verifier/types.js';
import { appendDigest, type NewDigestEntry } from '../core/review-digest.js';
import { isSecretPath } from '../core/enforcement.js';
import { contractDriftGate, loadRuleEngine } from '../modules/guards/index.js';
import { CHECK_OVERRIDE_NAMES, isSubagentType } from '../scanner/types.js';
import { completeWithChain } from '../providers/registry.js';
import { runTaskAdd } from '../commands/task/task-add.js';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { loadPlan, resolveState, statePath } from '../modules/state/index.js';
import { loadSettings, resolveRole } from '../modules/settings/index.js';
import { judgeEachTask, type JudgeTask } from '../modules/governance/index.js';
import { appendEvent } from '../core/activity/event-log.js';
import { EVENT_LOG_VERSION, type FindingData } from '../core/activity/event-types.js';
import {
  runRole, roleRunEffort, unsupportedProvider, type RoleRunInput, type RoleRunResult,
} from './role-run.js';

export const NO_VERDICT_SUMMARY = 'The milestone check gave no readable verdict';
const KINDS = ['defect', 'missed-criteria', 'contract', 'test-gap', 'security', 'style'];
const SEVERITIES = ['high', 'medium', 'low'];
const MAX_FIX_TASKS = 5;
const MAX_TARGETS = 5;

export interface Finding { taskId: string; kind: string; severity: string; file?: string }
export interface Verdict { verdict: 'pass' | 'fail'; summary: string; findings: Finding[] }

export interface ProposedTask {
  title: string;
  description: string;
  assignedSubagent: string;
  targetFiles: string[];
  verificationCommand: string;
  acceptanceCriteria: string[];
  complexity: string;
  dependencies?: string[];
}

function unreadable(): Verdict {
  return { verdict: 'fail', summary: NO_VERDICT_SUMMARY, findings: [] };
}

function validFinding(f: unknown): f is Finding {
  const o = f as Record<string, unknown> | null;
  if (!o || typeof o !== 'object') return false;
  const fileOk = o.file === undefined || typeof o.file === 'string';
  return typeof o.taskId === 'string' && KINDS.includes(o.kind as string)
    && SEVERITIES.includes(o.severity as string) && fileOk;
}

/** Strict: the last VERDICT line must be valid JSON of the exact shape, else the check fails. */
export function parseVerdict(text: string): Verdict {
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter((l) => l.startsWith('VERDICT '));
  const line = lines[lines.length - 1];
  if (!line) return unreadable();
  let doc: Record<string, unknown>;
  try {
    doc = JSON.parse(line.slice('VERDICT '.length));
  } catch {
    return unreadable();
  }
  if (!doc || typeof doc !== 'object') return unreadable();
  const { verdict, summary, findings } = doc;
  if (verdict !== 'pass' && verdict !== 'fail') return unreadable();
  if (typeof summary !== 'string' || summary.length > 120) return unreadable();
  if (!Array.isArray(findings) || !findings.every(validFinding)) return unreadable();
  return { verdict, summary, findings };
}

export function validateProposed(t: ProposedTask): string | null {
  if (!t || typeof t.title !== 'string' || !t.title.trim()) return 'no title';
  if (!isSubagentType(t.assignedSubagent)) return 'unknown role';
  const files = Array.isArray(t.targetFiles) ? t.targetFiles : null;
  if (!files || files.length > MAX_TARGETS) return 'target files missing or over 5';
  const bad = files.find((f) => typeof f !== 'string' || /^\.ai[\\/]/.test(f) || isSecretPath(f));
  if (bad !== undefined) return `forbidden target ${bad}`;
  if (CHECK_OVERRIDE_NAMES.test(t.verificationCommand ?? '')) return 'gate override in check';
  return null;
}

export interface CheckDeps {
  verify: (root: string, milestoneId: string) => Promise<BatchVerificationResult>;
  role: (input: RoleRunInput) => Promise<RoleRunResult>;
  architect: (prompt: string) => Promise<string>;
  addTask: (
    root: string, milestoneId: string, task: ProposedTask, fixes?: string[],
  ) => Promise<string | null>;
  file?: (root: string, finding: Finding) => void;
  digest: (root: string, entry: NewDigestEntry) => void;
  /** API and UI contract drift on the milestone branch, as messages. */
  drift?: (cwd: string) => DriftLines;
  rules?: (cwd: string) => Promise<DriftLines>;
  /** Opt-in judge of each finished task's diff. Its failure never fails the check. */
  judge?: (o: CheckOptions) => Promise<void>;
}

export interface DriftLines {
  blocking: string[];
  warnings: string[];
}

const NO_DRIFT: DriftLines = { blocking: [], warnings: [] };

/** The whole-project drift gate, missing contract routes included. Never throws. */
export function milestoneDrift(cwd: string): DriftLines {
  try {
    const gate = contractDriftGate(cwd);
    if (!gate) return NO_DRIFT;
    const text = (i: { message: string }) => `contract drift: ${i.message}`;
    return { blocking: gate.blocking.map(text), warnings: gate.warnings.map(text) };
  } catch {
    return NO_DRIFT;
  }
}

export async function milestoneRules(cwd: string): Promise<DriftLines> {
  const { runProjectRules } = await loadRuleEngine();
  const report = runProjectRules(cwd);
  const lines: DriftLines = { blocking: [], warnings: [] };
  for (const { rule, file, line, message, path } of report?.open ?? []) {
    const target = rule.mode === 'block' ? lines.blocking : lines.warnings;
    const trace = path?.length ? ' Path: ' + path.join(' -> ') : '';
    target.push(`project rule: ${rule.id} ${file}:${line} ${message}. ${rule.reason} ${rule.fix}${trace}`);
  }
  return lines;
}

export interface CheckOptions {
  root: string;
  cwd: string;
  milestoneId: string;
  tasksSummary: string;
  baseRef: string;
  branch: string;
  fixRounds: number;
  maxFixRounds?: number;
  checkModel?: string;
  checkProvider?: string;
  fixModel?: string;
}

export type CheckOutcome =
  | { status: 'pass'; summary: string; fixRounds: number }
  | { status: 'fixing'; added: string[]; skipped: number; fixRounds: number }
  | { status: 'hold'; reason: string; fixRounds: number }
  | { status: 'paused'; resumeAt: number | null; fixRounds: number };

/**
 * How to end the report, spelled from the lists parseVerdict enforces so the two cannot drift. nativ
 * files the findings from this line, so the verifier must not file them again.
 */
export function verdictInstruction(): string {
  const finding = `{"taskId":"<task id>","kind":"${KINDS.join('|')}",`
    + `"severity":"${SEVERITIES.join('|')}","file":"<optional path>"}`;
  return [
    'Report as your guide says, but do not run nativ finding add or nativ verdict: '
      + 'nativ files the findings from your verdict line.',
    'Then print one last line, with the JSON on that one line:',
    `VERDICT {"verdict":"pass|fail","summary":"<at most 120 characters>","findings":[${finding}]}`,
    'A pass has an empty findings list. Use only the kind and severity values shown.',
  ].join('\n');
}

function findingSection(title: string, lines: DriftLines): string {
  const seen = [...lines.blocking, ...lines.warnings];
  return seen.length ? `${title}:\n${seen.slice(0, 20).join('\n')}\n` : '';
}

function verifierPrompt(o: CheckOptions, drift: DriftLines, rules: DriftLines): string {
  return `Check milestone ${o.milestoneId}.\n${o.tasksSummary}\n`
    + `Use git diff ${o.baseRef}..${o.branch}.\n`
    + findingSection('Contract drift found by nativ', drift)
    + findingSection('Project rule findings found by nativ', rules)
    + verdictInstruction();
}

/** Findings first (reason finding), then failed checks not already named (regression). */
export function fixLinks(failedIds: string[], v: Verdict): string[] {
  const links = new Map<string, string>();
  for (const f of v.findings) links.set(f.taskId, 'finding');
  for (const id of failedIds) if (!links.has(id)) links.set(id, 'regression');
  return [...links].map(([id, reason]) => `${id}:${reason}`);
}

function fileFinding(root: string, f: Finding): void {
  const data = {
    id: `f-${crypto.randomBytes(3).toString('hex')}`, kind: f.kind, severity: f.severity,
    ...(f.file ? { path: f.file } : {}),
  } as FindingData;
  appendEvent(root, {
    v: EVENT_LOG_VERSION, at: new Date().toISOString(), src: 'queue', lane: { id: 'queue' },
    task: { id: f.taskId, via: 'command' }, kind: 'finding', data,
  });
}

function batchFailures(batch: BatchVerificationResult): string[] {
  return batch.tasks.filter((t) => !t.result.success && !t.result.skipped)
    .map((t) => `${t.taskId}: ${t.result.command} exit ${t.result.exitCode}`);
}

function architectPrompt(o: CheckOptions, failures: string[], v: Verdict): string {
  return `Milestone ${o.milestoneId} failed its check.\n${o.tasksSummary}\n`
    + `Batch failures:\n${failures.join('\n') || 'none'}\nFindings:\n${JSON.stringify(v.findings)}\n`
    + 'Answer JSON only: {"tasks":[{title,description,assignedSubagent,targetFiles,'
    + `verificationCommand,acceptanceCriteria,complexity,dependencies?}]}, at most ${MAX_FIX_TASKS}.`;
}

function parseProposed(text: string): ProposedTask[] {
  try {
    const doc = JSON.parse(text);
    return Array.isArray(doc?.tasks) ? doc.tasks.slice(0, MAX_FIX_TASKS) : [];
  } catch {
    return [];
  }
}

async function fixRound(
  o: CheckOptions, deps: CheckDeps, failures: string[], v: Verdict, failedIds: string[],
): Promise<{ added: string[]; skipped: number }> {
  const proposed = parseProposed(await deps.architect(architectPrompt(o, failures, v)));
  const added: string[] = [];
  const links = fixLinks(failedIds, v);
  let skipped = 0;
  for (const task of proposed) {
    const valid = validateProposed(task) === null;
    const id = valid ? await deps.addTask(o.root, o.milestoneId, task, links) : null;
    if (!id) {
      skipped++;
      continue;
    }
    added.push(id);
    deps.digest(o.root, {
      kind: 'task_add', ref: id, taskId: id, decision: 'applied',
      summary: `Fix task for ${o.milestoneId}: ${task.title}`,
      decider: { kind: 'agent', role: 'architect', provider: 'chain', model: o.fixModel ?? 'default' },
      undo: { before: { id } },
    });
  }
  return { added, skipped };
}

async function judgeQuietly(o: CheckOptions, deps: CheckDeps): Promise<void> {
  try {
    await deps.judge?.(o);
  } catch {
    // A judge problem leaves tasks not measured; the check itself goes on.
  }
}

function taskDiff(o: CheckOptions, files: string[]): string {
  const args = ['diff', `${o.baseRef}..${o.branch}`, '--', ...files];
  try {
    return execFileSync('git', args, { cwd: o.cwd, encoding: 'utf8', maxBuffer: 8_000_000 });
  } catch {
    return '';
  }
}

/** Judges the milestone's completed tasks when evals.judgeEachTask is on. */
export async function judgeMilestoneTasks(o: CheckOptions): Promise<void> {
  if (!loadSettings(o.root).evals.judgeEachTask) return;
  const plan = loadPlan(statePath(resolveState(o.root), 'plan'));
  const milestone = plan?.milestones.find((m) => m.id === o.milestoneId);
  const tasks: JudgeTask[] = (milestone?.tasks ?? [])
    .filter((t) => t.status === 'completed')
    .map((t) => ({
      id: t.id, title: t.title, description: t.description, targetFiles: t.targetFiles,
      assignedSubagent: t.assignedSubagent, diff: taskDiff(o, t.targetFiles ?? []),
    }));
  const deps = {
    resolve: (role: Parameters<typeof resolveRole>[1]) => {
      const r = resolveRole(o.root, role);
      return { provider: r.provider, model: r.model };
    },
    complete: completeWithChain,
  };
  await judgeEachTask(o.root, tasks, deps);
}

/** Batch plus verifier verdict; one fix round on failure, then the queue holds. */
export async function checkMilestone(o: CheckOptions, deps: CheckDeps): Promise<CheckOutcome> {
  const unsupported = unsupportedProvider('verifier', o.checkProvider);
  if (unsupported) return { status: 'hold', reason: unsupported, fixRounds: o.fixRounds };
  const batch = await deps.verify(o.root, o.milestoneId);
  const drift = deps.drift?.(o.cwd) ?? NO_DRIFT;
  let rules: DriftLines;
  try {
    rules = await deps.rules?.(o.cwd) ?? NO_DRIFT;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { status: 'hold', reason: 'Project rules could not run: ' + message, fixRounds: o.fixRounds };
  }
  const blocking = [...drift.blocking, ...rules.blocking];
  await judgeQuietly(o, deps);
  const run = await deps.role({
    role: 'verifier', cwd: o.cwd, prompt: verifierPrompt(o, drift, rules), model: o.checkModel,
    provider: o.checkProvider, effort: roleRunEffort(o.root, 'verifier'),
  });
  if (run.status === 'failed' && run.config) {
    return { status: 'hold', reason: run.error, fixRounds: o.fixRounds };
  }
  if (run.status === 'limited') return { status: 'paused', resumeAt: run.resumeAt, fixRounds: o.fixRounds };
  const verdict = run.status === 'done' ? parseVerdict(run.text) : unreadable();
  if (batch.failed === 0 && verdict.verdict === 'pass' && blocking.length === 0) {
    return { status: 'pass', summary: verdict.summary, fixRounds: o.fixRounds };
  }
  if (o.fixRounds >= (o.maxFixRounds ?? 1)) {
    return { status: 'hold', reason: 'check_failed', fixRounds: o.fixRounds };
  }
  const rounds = o.fixRounds + 1;
  const failedIds = batch.tasks.filter((t) => !t.result.success && !t.result.skipped)
    .map((t) => t.taskId);
  for (const f of verdict.findings) deps.file?.(o.root, f);
  const { added, skipped } = await fixRound(
    o, deps, [...batchFailures(batch), ...blocking], verdict, failedIds,
  );
  if (!added.length) return { status: 'hold', reason: 'check_failed', fixRounds: rounds };
  return { status: 'fixing', added, skipped, fixRounds: rounds };
}

export function defaultCheckDeps(root: string, fixModel?: string): CheckDeps {
  return {
    verify: (dir, milestoneId) => verifyBatch(dir, { milestoneId }),
    role: (input) => runRole(input),
    architect: async (prompt) => {
      const reply = await completeWithChain('architect', root, { prompt, json: true, model: fixModel });
      return reply.text;
    },
    file: fileFinding,
    addTask: async (dir, milestone, t, fixes) => {
      const added = await runTaskAdd(t.title, dir, {
        milestone, agent: t.assignedSubagent, verify: t.verificationCommand, files: t.targetFiles,
        description: t.description, deps: t.dependencies, complexity: t.complexity,
        accept: t.acceptanceCriteria, fixes, json: true,
      });
      return added ? added.task.id : null;
    },
    digest: (dir, entry) => { appendDigest(dir, entry); },
    drift: milestoneDrift,
    rules: milestoneRules,
    judge: judgeMilestoneTasks,
  };
}
