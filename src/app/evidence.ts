// PR evidence pack: what nativ recorded about a set of tasks, ready to paste into a pull request.
// Read-only: it never writes state, pushes or opens a pull request.
import { execFile } from 'node:child_process';
import path from 'node:path';
import { promisify } from 'node:util';
import {
  loadPlan, matchesTarget, normalizeSlashes, redactSecrets, resolveGitHead, resolveMainRoot, resolveState,
  statePath, type MasterPlan, type MasterPlanTask,
} from '../modules/state/index.js';
import {
  GitChangesError, loadTelemetry, readEvents, taskChanges, type ActivityEvent, type FindingData,
  type TaskChangesFact, type VerdictData,
} from '../modules/insights/index.js';
import { escalationStore } from '../modules/governance/index.js';
import { checkContractDrift, loadContractDriftSettings, type DriftIssue } from '../modules/guards/index.js';
import { findArchivedMilestoneId } from '../modules/plan/index.js';
import {
  artifactKey, currentProof, gapsFirst, loadMerges, loadProof, type ArtifactRecord, type MergeCheck,
  type MergeRecord, type ProofCriterion, type TestReviewRecord,
} from '../modules/gate/index.js';
import { describeOverrides, refused, withoutBookkeeping, type OverrideView, type Refused } from './task-shared.js';
import {
  loadLineStats, rankRisk, summarizeRisk, type RiskFile, type RiskLevel, type RiskSummary,
} from './risk.js';
import {
  cell, code, fileList, MAX_LISTED_FILES, testRecordsOf, testRiskRowsOf, testsLines,
} from './evidence-tests.js';

export { describeOverrides };

const run = promisify(execFile);

export const EVIDENCE_FORMAT_VERSION = 2;

/** Distinct paths kept per hook rule, so a noisy agent cannot bloat the pack. */
const MAX_GUARD_PATHS = 20;

export interface EvidenceGate {
  /** Gate runs recorded for the task, oldest first. */
  runs: number;
  failed: number;
  last?: { pass: boolean; at: string; durationMs: number; failedPhase?: string; skipped?: boolean };
}

export interface EvidenceScope {
  /**
   * Where the changed files came from: the list recorded when the task completed, the task's
   * worktree, the commit it started from (still in progress), or nowhere.
   */
  source: 'recorded' | 'worktree' | 'main' | 'none';
  base: string | null;
  changed: string[];
  /** Changed files that match none of the task's target files. */
  outside: string[];
  /** Changed files left out of the recorded list because it hit its cap. */
  more?: number;
  note?: string;
}

export interface EvidenceCost {
  /** API-reported spend; null when no priced native run was recorded. */
  actualUsd: number | null;
  /** nativ's own estimate; null when none was recorded or the model has no price. */
  estimatedUsd: number | null;
  tokens: number;
  /** True when no API-reported usage was recorded, so `tokens` is nativ's estimate. */
  tokensEstimated: boolean;
  models: string[];
}

/** An artifact listed by path under the settings root; its content is never read. */
export interface EvidenceArtifact extends ArtifactRecord {
  path: string;
  /** When the attempt that produced it ran. */
  at: string;
}

export interface EvidenceCriterion extends Omit<ProofCriterion, 'artifacts'> {
  artifacts?: EvidenceArtifact[];
}

/** The combined check of the task's newest merge that ran one: the commit it ran on and what it found. */
export interface EvidenceCombined {
  commit: string;
  /** The receiving branch's commit before the merge. */
  target: string;
  /** When the merge record was written. */
  at: string;
  outcome: 'merged' | 'clash';
  checks: MergeCheck[];
  /** What the work clashed with; set for a clash. */
  clash?: string;
  /** True when a newer merge of the task ran without checks, such as a merge with --force. */
  laterUnchecked?: boolean;
}

export interface EvidenceTask {
  id: string;
  title: string;
  milestoneId: string;
  status: string;
  role: string;
  completedAt?: string;
  acceptanceCriteria: string[];
  /** Each criterion with its proof, gaps first; stale when the code changed since it ran. */
  criteria: EvidenceCriterion[];
  targetFiles: string[];
  verificationCommand: string;
  gate: EvidenceGate;
  overrides: OverrideView[];
  /** The newest combined check of the task's merges; absent when no merge ran one. */
  combined?: EvidenceCombined;
  /** The test changes recorded when the task completed; absent when none was recorded. */
  tests?: TestReviewRecord;
  scope: EvidenceScope;
  /** Writes the hooks denied or warned about, counted by rule and mode. */
  guardEvents: Array<{ rule: string; mode: string; count: number; paths?: string[] }>;
  escalations: Array<{ id: string; type: string; status: string; summary: string }>;
  findings: FindingData[];
  /**
   * The verifier's latest verdict; null when none was recorded. `stale` is true when the task
   * completed again after it, so the verdict is about an earlier version of the work.
   */
  verdict: { result: 'pass' | 'fail'; at: string; findings: VerdictData['findings']; stale: boolean } | null;
  /** Backend languages whose API routes nativ cannot read, so they are not checked. */
  drift: { checked: boolean; reason?: string; issues: DriftIssue[]; notChecked?: string[] };
  cost: EvidenceCost | null;
}

export interface EvidencePack {
  version: typeof EVIDENCE_FORMAT_VERSION;
  generatedAt: string;
  head: string | null;
  /** Set with --base: the branch diff and the files in it no listed task targets. */
  branch?: { base: string; changed: string[]; outside: string[] };
  tasks: EvidenceTask[];
  /** Every covered file, riskiest first; see risk.ts for how the score is made. */
  risk: { summary: RiskSummary; files: RiskFile[] };
}

export interface EvidenceInput {
  dir?: string;
  /** Task ids or milestone ids; a milestone expands to its live tasks. */
  ids: string[];
  /** Compare the branch with this ref (for example main) to list every file the PR changes. */
  base?: string;
}

export type EvidenceResult = { ok: true; pack: EvidencePack } | Refused;

async function git(cwd: string, args: string[]): Promise<string> {
  const { stdout } = await run('git', args, { cwd, windowsHide: true, maxBuffer: 16 * 1024 * 1024 });
  return stdout;
}

interface Picked { task: MasterPlanTask; milestoneId: string }

function pickTasks(plan: MasterPlan, ids: string[]): Picked[] | Refused {
  const out: Picked[] = [];
  const seen = new Set<string>();
  const add = (task: MasterPlanTask, milestoneId: string) => {
    if (seen.has(task.id)) return;
    seen.add(task.id);
    out.push({ task, milestoneId });
  };
  for (const id of ids) {
    const milestone = plan.milestones.find((m) => m.id === id);
    if (milestone) {
      if (milestone.archived) {
        return refused('archived', `Milestone [${id}] is archived; the pack covers tasks in the live plan only.`);
      }
      for (const t of milestone.tasks) if (t.status !== 'dropped') add(t, milestone.id);
      continue;
    }
    const m = plan.milestones.find((x) => x.tasks.some((t) => t.id === id));
    if (m) {
      add(m.tasks.find((t) => t.id === id)!, m.id);
      continue;
    }
    const archivedIn = findArchivedMilestoneId(plan, id);
    if (archivedIn) {
      return refused('archived', `Task [${id}] was archived with milestone [${archivedIn}]; `
        + 'the pack covers tasks in the live plan only.');
    }
    return refused('not_found', `[${id}] is neither a task nor a milestone in the plan.`);
  }
  if (!out.length) return refused('empty', 'No tasks to report: the milestones given have no live tasks.');
  return out;
}

export function verifyRunsOf(events: ActivityEvent[]): Array<{ at: string; pass: boolean }> {
  return events.flatMap((e) => (e.kind === 'verify' ? [{ at: e.at, pass: Boolean(e.data.pass) }] : []));
}

function gateOf(events: ActivityEvent[]): EvidenceGate {
  const runs = events.flatMap((e) => (e.kind === 'verify' ? [{ at: e.at, ...e.data }] : []));
  const last = runs[runs.length - 1];
  return {
    runs: runs.length,
    failed: runs.filter((r) => !r.pass).length,
    ...(last ? {
      last: {
        pass: last.pass, at: last.at, durationMs: last.durationMs,
        ...(last.failedPhase ? { failedPhase: last.failedPhase } : {}),
        ...(last.skipped ? { skipped: true } : {}),
      },
    } : {}),
  };
}

function withArtifactPaths(root: string, task: MasterPlanTask): EvidenceCriterion[] {
  const proof = currentProof(root, task).criteria;
  const at = loadProof(root, task.id).attempts.at(-1)?.at;
  return gapsFirst(proof).map(({ artifacts, ...rest }) => {
    if (!artifacts || !at) return rest;
    const listed = artifacts.map((a) => ({
      ...a,
      at,
      path: ['proof-artifacts', task.id, at, a.check].map(artifactKey).concat(a.file).join('/'),
    }));
    return { ...rest, artifacts: listed };
  });
}

const inTargets = (file: string, targets: string[]) => targets.some((t) => matchesTarget(file, t));

function verdictOf(events: ActivityEvent[]): EvidenceTask['verdict'] {
  let completedAt = '';
  let latest: EvidenceTask['verdict'] = null;
  for (const e of events) {
    if (e.kind === 'task' && e.data.action === 'complete') completedAt = e.at;
    if (e.kind === 'verdict' && !('criterion' in e.data)) latest = { result: e.data.result, at: e.at, findings: e.data.findings, stale: false };
  }
  if (latest && completedAt > latest.at) latest.stale = true;
  return latest;
}

function recordedChanges(events: ActivityEvent[]): TaskChangesFact | undefined {
  for (let i = events.length - 1; i >= 0; i--) {
    const e = events[i];
    if (e.kind === 'task' && e.data.action === 'complete') return e.data.changes;
  }
  return undefined;
}

function scopeFrom(
  root: string, task: MasterPlanTask, source: EvidenceScope['source'], base: string | null, files: string[],
  more?: number,
): EvidenceScope {
  const changed = withoutBookkeeping(root, files.map(normalizeSlashes)).sort();
  const outside = task.targetFiles.length ? changed.filter((f) => !inTargets(f, task.targetFiles)) : [];
  return { source, base, changed, outside, ...(more ? { more } : {}) };
}

async function scopeOf(root: string, task: MasterPlanTask, events: ActivityEvent[]): Promise<EvidenceScope> {
  const recorded = task.status === 'completed' ? recordedChanges(events) : undefined;
  if (recorded) return scopeFrom(root, task, 'recorded', recorded.base, recorded.files, recorded.more);
  try {
    const live = await taskChanges(root, task.id);
    return scopeFrom(root, task, live.scope, live.base, live.files.map((f) => f.path));
  } catch (err) {
    const noBase = err instanceof GitChangesError && err.code === 'NO_BASELINE';
    const note = !noBase ? 'Changed files could not be read from git.'
      : task.status === 'completed'
        ? 'The task completed before nativ recorded changed files; pass --base to check the branch instead.'
        : 'No start commit was recorded for this task.';
    return { source: 'none', base: null, changed: [], outside: [], note };
  }
}

function guardEventsOf(
  telemetry: ReturnType<typeof loadTelemetry>, taskId: string,
): EvidenceTask['guardEvents'] {
  const counts = new Map<string, { rule: string; mode: string; count: number; paths?: string[] }>();
  for (const v of telemetry.violations ?? []) {
    if (!v.taskIds?.includes(taskId)) continue;
    const key = `${v.rule}\0${v.mode}`;
    const entry = counts.get(key) ?? { rule: v.rule, mode: v.mode, count: 0 };
    entry.count++;
    const file = v.path ? normalizeSlashes(v.path) : '';
    if (file && !entry.paths?.includes(file) && (entry.paths?.length ?? 0) < MAX_GUARD_PATHS) {
      (entry.paths ??= []).push(file);
    }
    counts.set(key, entry);
  }
  return [...counts.values()].sort((a, b) => b.count - a.count);
}

function costOf(telemetry: ReturnType<typeof loadTelemetry>, taskId: string): EvidenceCost | null {
  const records = telemetry.tasks.filter((r) => r?.taskId === taskId);
  if (!records.length) return null;
  let actual: number | null = null;
  let estimated: number | null = null;
  let tokens = 0;
  let reported = false;
  const models = new Set<string>();
  for (const r of records) {
    const usage = r.actualUsage;
    if (usage) {
      reported = true;
      tokens += (usage.inputTokens || 0) + (usage.outputTokens || 0)
        + (usage.cacheReadTokens || 0) + (usage.cacheCreationTokens || 0);
      if (typeof usage.costUsd === 'number' && Number.isFinite(usage.costUsd)) actual = (actual ?? 0) + usage.costUsd;
      for (const m of Object.keys(r.actualUsageByModel ?? {})) models.add(m);
      if (usage.model) models.add(usage.model);
    } else if (r.tokens) {
      tokens += r.tokens.totalEstimated || 0;
    }
    const est = r.tokens?.costUsdEstimated;
    if (typeof est === 'number' && Number.isFinite(est)) estimated = (estimated ?? 0) + est;
  }
  return { actualUsd: actual, estimatedUsd: estimated, tokens, tokensEstimated: !reported, models: [...models].sort() };
}

// A merge record file that cannot be read stops the pack, so a missing record never reads as none.
function mergesOf(root: string): MergeRecord[] | Refused {
  try {
    return loadMerges(root);
  } catch (err) {
    return refused('bad_merges', (err as Error).message);
  }
}

// The task's newest merge that ran a combined check. A merge after it without checks sets
// laterUnchecked, so a forced merge is not hidden.
function combinedOf(merges: MergeRecord[], taskId: string): EvidenceCombined | undefined {
  const mine = merges.filter((r) => r.taskId === taskId);
  const newest = mine.filter((r) => r.checks !== undefined).at(-1);
  if (!newest?.checks) return undefined;
  const laterUnchecked = mine.at(-1) !== newest;
  return {
    commit: newest.commit, target: newest.target, at: newest.at,
    outcome: newest.outcome, checks: newest.checks,
    ...(newest.clash ? { clash: newest.clash } : {}),
    ...(laterUnchecked ? { laterUnchecked: true } : {}),
  };
}

function driftOf(root: string, files: string[]): EvidenceTask['drift'] {
  const settings = loadContractDriftSettings(root);
  if (!settings.api && !settings.ui) return { checked: false, reason: 'The contracts and design parts are off.', issues: [] };
  if (settings.mode === 'off' && settings.missingRoutes === 'off') {
    return { checked: false, reason: 'contractDrift.mode is off.', issues: [] };
  }
  if (!files.length) return { checked: false, reason: 'No changed files to check.', issues: [] };
  const report = checkContractDrift(root, { settings, scope: files });
  const notChecked = report.api.notChecked ?? [];
  return { checked: report.api.checked || report.ui.checked, issues: report.issues, notChecked };
}

async function branchOf(root: string, base: string, targets: string[]): Promise<EvidencePack['branch'] | Refused> {
  let names: string;
  try {
    await git(root, ['rev-parse', '--verify', `${base}^{commit}`]);
    names = await git(root, ['diff', '--name-only', '-z', `${base}...HEAD`, '--']);
  } catch {
    return refused('bad_base', `Cannot compare with "${base}": it is not a commit git knows here.`);
  }
  const changed = withoutBookkeeping(root, names.split('\0').filter(Boolean).map(normalizeSlashes)).sort();
  return { base, changed, outside: changed.filter((f) => !inTargets(f, targets)) };
}

/** Gathers the evidence for the given tasks and milestones. */
export async function buildEvidence(input: EvidenceInput): Promise<EvidenceResult> {
  const root = resolveMainRoot(path.resolve(input.dir || process.cwd()));
  const ids = input.ids.map((i) => i.trim()).filter(Boolean);
  if (!ids.length) return refused('no_ids', 'Give at least one task id or milestone id.');
  const state = resolveState(root);
  const plan = loadPlan(statePath(state, 'plan'), { silent: true });
  if (!plan) return refused('no_plan', 'No plan found. Run nativ init first.');
  const picked = pickTasks(plan, ids);
  if (!Array.isArray(picked)) return picked;

  const events = readEvents(root).events;
  const byTask = new Map<string, ActivityEvent[]>();
  for (const e of events) {
    if (!e.task) continue;
    const list = byTask.get(e.task.id) ?? [];
    list.push(e);
    byTask.set(e.task.id, list);
  }
  const telemetry = loadTelemetry(statePath(state, 'telemetry'));
  const escalations = escalationStore.loadEscalationFile(root, plan.projectName).escalations;
  const merges = mergesOf(root);
  if (!Array.isArray(merges)) return merges;
  const records = testRecordsOf(root);
  if (!Array.isArray(records)) return records;

  let branch: EvidencePack['branch'];
  if (input.base) {
    const all = picked.flatMap((p) => p.task.targetFiles);
    const b = await branchOf(root, input.base, all);
    if (b && 'ok' in b) return b;
    branch = b;
  }

  const tasks: EvidenceTask[] = [];
  for (const { task, milestoneId } of picked) {
    const mine = byTask.get(task.id) ?? [];
    const scope = await scopeOf(root, task, mine);
    const combined = combinedOf(merges, task.id);
    const tests = records.find((r) => r.taskId === task.id);
    const driftFiles = branch
      ? branch.changed.filter((f) => inTargets(f, task.targetFiles))
      : scope.changed;
    tasks.push({
      id: task.id,
      title: task.title,
      milestoneId,
      status: task.status,
      role: task.assignedSubagent,
      ...(task.completedAt ? { completedAt: task.completedAt } : {}),
      acceptanceCriteria: task.acceptanceCriteria ?? [],
      criteria: withArtifactPaths(root, task),
      targetFiles: task.targetFiles,
      verificationCommand: task.verificationCommand,
      gate: gateOf(mine),
      overrides: describeOverrides(task.overrides ?? [], verifyRunsOf(mine)),
      ...(combined ? { combined } : {}),
      ...(tests ? { tests } : {}),
      scope,
      guardEvents: guardEventsOf(telemetry, task.id),
      escalations: escalations.filter((e) => e.taskId === task.id).map((e) => ({
        id: e.id, type: e.type, status: e.status, summary: e.summary,
      })),
      findings: mine.flatMap((e) => (e.kind === 'finding' ? [e.data] : [])),
      verdict: verdictOf(mine),
      drift: driftOf(root, driftFiles),
      cost: costOf(telemetry, task.id),
    });
  }

  const pack: EvidencePack = {
    version: EVIDENCE_FORMAT_VERSION,
    generatedAt: new Date().toISOString(),
    head: resolveGitHead(root),
    ...(branch ? { branch } : {}),
    tasks,
    risk: { summary: { high: 0, medium: 0, low: 0 }, files: [] },
  };
  const files = rankRisk(root, pack, await loadLineStats(root, pack));
  pack.risk = { summary: summarizeRisk(files), files };
  return { ok: true, pack };
}

// ─── Markdown ────────────────────────────────────────────────────────────────

const usd = (n: number) => `$${n < 0.01 && n > 0 ? n.toFixed(4) : n.toFixed(2)}`;

function gateCell(t: EvidenceTask): string {
  if (t.overrides.some((o) => o.action === 'complete --no-verify')) return '⚠️ skipped (--no-verify)';
  const last = t.gate.last;
  if (!last) return 'no run recorded';
  if (last.skipped) return 'skipped';
  const runs = t.gate.runs === 1 ? '1 run' : `${t.gate.runs} runs`;
  return last.pass ? `✅ passed (${runs})` : `❌ failed (${runs})`;
}

function findingsCell(t: EvidenceTask): string {
  if (!t.findings.length) return 'none filed';
  const n = (s: string) => t.findings.filter((f) => f.severity === s).length;
  return [['high', n('high')], ['medium', n('medium')], ['low', n('low')]]
    .filter(([, c]) => c).map(([s, c]) => `${c} ${s}`).join(', ');
}

function verifierCell(t: EvidenceTask): string {
  const v = t.verdict;
  const filed = t.findings.length ? ` · ${findingsCell(t)}` : '';
  if (!v) return `not run${filed}`;
  if (v.stale) return `⚠️ stale (${v.result} before the last completion)${filed}`;
  return `${v.result === 'pass' ? '✅ passed' : '❌ failed'}${filed}`;
}

function scopeCell(t: EvidenceTask): string {
  if (t.scope.source === 'none') return 'unknown';
  if (!t.scope.changed.length) return 'no changes';
  return t.scope.outside.length ? `⚠️ ${t.scope.outside.length} outside` : 'within targets';
}

function driftCell(t: EvidenceTask): string {
  if (!t.drift.checked) return 'not checked';
  if (t.drift.issues.length) return `⚠️ ${t.drift.issues.length}`;
  return t.drift.notChecked?.length ? 'not checked' : 'none';
}

function costCell(c: EvidenceCost | null): string {
  if (!c) return '-';
  if (c.actualUsd !== null) return usd(c.actualUsd);
  if (c.estimatedUsd !== null) return `~${usd(c.estimatedUsd)}`;
  return '-';
}

function combinedPassLine(c: EvidenceCombined): string {
  const n = c.checks.length;
  return `**Combined check**: passed on ${code(c.commit.slice(0, 12))} with the work merged before it: `
    + `${n} check${n === 1 ? '' : 's'}.`;
}

// A clash stops at the check that failed, and the record names the work it clashed with.
function combinedClashLine(c: EvidenceCombined): string {
  const failed = c.checks.find((check) => !check.ok)?.command ?? 'an unnamed check';
  const clashed = c.clash ?? 'an unnamed change';
  return `**Combined check**: failed on ${code(c.commit.slice(0, 12))}: ${code(failed)}. `
    + `It clashes with ${cell(clashed)}.`;
}

const LATER_UNCHECKED = 'A later merge ran without this check.';

function combinedLine(c: EvidenceCombined): string {
  const line = c.outcome === 'merged' ? combinedPassLine(c) : combinedClashLine(c);
  if (!c.laterUnchecked) return line;
  return `${line} ${LATER_UNCHECKED}`;
}

const MAX_SHOWN_CASES = 5;

function casesText(cases: string[]): string {
  if (!cases.length) return '';
  const shown = cases.slice(0, MAX_SHOWN_CASES).join(', ');
  const more = cases.length - MAX_SHOWN_CASES;
  return ` Cases: ${shown}${more > 0 ? ` and ${more} more` : ''}.`;
}

function artifactLines(c: EvidenceCriterion): string[] {
  if (!c.artifacts?.length) return [];
  const stale = c.stale ? ' (stale)' : '';
  const items = c.artifacts.map((a) => `- ${a.kind}: ${code(a.path)} (${a.bytes} bytes, ${a.at})`);
  return [`Artifacts for ${c.id}${stale}:`, ...items, ''];
}

function proofRows(criteria: EvidenceCriterion[]): string[] {
  if (!criteria.length) return [];
  return [
    '**Acceptance proof**',
    '',
    '| Criterion | Outcome | Why | Checks | At |',
    '| :--- | :--- | :--- | :--- | :--- |',
    ...criteria.map((c) => `| ${c.id}: ${cell(c.text)} | ${c.outcome} | ${cell(c.reason + casesText(c.cases))} | `
      + `${c.checks.length ? cell(c.checks.join(', ')) : '-'} | ${c.at ?? '-'} |`),
    '',
    ...criteria.flatMap(artifactLines),
  ];
}

function taskSection(t: EvidenceTask): string[] {
  const out = [`### ${t.id}: ${cell(t.title)}`, ''];
  out.push(`Milestone ${code(t.milestoneId)} · ${t.role} · ${t.status}`
    + (t.completedAt ? ` · completed ${t.completedAt}` : ''), '');

  out.push('**Acceptance criteria**');
  if (t.acceptanceCriteria.length) out.push(...t.acceptanceCriteria.map((c) => `- ${c}`));
  else out.push('- None written in the plan.');
  out.push('');
  out.push(...proofRows(t.criteria));

  const g = t.gate;
  const check = t.verificationCommand ? code(t.verificationCommand) : 'no task check';
  let gate = `**Gate**: ${check}. `;
  if (!g.last) gate += 'No gate run recorded.';
  else {
    gate += g.last.skipped ? 'The last run was skipped' : g.last.pass ? 'The last run passed' : 'The last run failed';
    if (g.last.failedPhase && !g.last.pass) gate += ` in the ${g.last.failedPhase} phase`;
    gate += ` (${(g.last.durationMs / 1000).toFixed(1)} s). ${g.runs} run${g.runs === 1 ? '' : 's'} in all, ${g.failed} failed.`;
  }
  out.push(gate);
  for (const o of t.overrides) {
    const by = o.by ? ` by ${o.by}` : '';
    out.push(`- ⚠️ Override: ${code(o.action)} at ${o.at}${by}. Lifted: ${o.lifted}. Gate after: ${o.gateAfter}.`);
  }
  if (t.combined) out.push(combinedLine(t.combined));
  out.push('');
  if (t.status === 'completed') out.push(...testsLines(t.tests), '');

  const s = t.scope;
  if (s.source === 'none') out.push(`**Scope**: unknown. ${s.note ?? ''}`.trim());
  else {
    const n = s.changed.length;
    const total = n + (s.more ?? 0);
    let line = `**Scope**: ${total} changed file${total === 1 ? '' : 's'}`;
    line += s.outside.length ? `, ${s.outside.length} outside the target files: ${fileList(s.outside)}.`
      : s.more ? `; the ${n} recorded are all within the target files.` : ', all within the target files.';
    if (s.more) line += ` ${s.more} more were not recorded; pass --base to check them.`;
    if (s.note) line += ` ${s.note}`;
    out.push(line);
  }
  if (t.guardEvents.length) {
    const parts = t.guardEvents.map((v) => `${v.rule} ${v.mode === 'block' ? 'blocked' : 'warned'} ×${v.count}`);
    out.push(`Hooks stopped or flagged writes: ${parts.join(', ')}.`);
  }
  out.push('');

  const unread = t.drift.notChecked ?? [];
  if (!t.drift.checked && !unread.length) {
    out.push(`**Contract drift**: not checked. ${t.drift.reason ?? ''}`.trim());
  } else if (!t.drift.issues.length) {
    out.push(unread.length
      ? `**Contract drift**: API not checked for ${unread.join(', ')}.`
      : '**Contract drift**: none in the changed files.');
  } else {
    out.push(`**Contract drift**: ${t.drift.issues.length} issue${t.drift.issues.length === 1 ? '' : 's'}.`);
    for (const i of t.drift.issues.slice(0, MAX_LISTED_FILES)) {
      const where = i.file ? ` (${code(i.file + (i.line ? `:${i.line}` : ''))})` : '';
      out.push(`- ${i.message}${where}`);
    }
    if (unread.length) out.push(`API not checked for ${unread.join(', ')}.`);
  }
  out.push('');

  const v = t.verdict;
  if (!v) out.push('**Verifier**: no verdict recorded.');
  else {
    const counts = `${v.findings.high} high, ${v.findings.medium} medium, ${v.findings.low} low`;
    out.push(`**Verifier**: ${v.result === 'pass' ? 'passed' : 'failed'} at ${v.at} with ${counts} filed in that round.`
      + (v.stale ? ' ⚠️ The task completed again after this verdict, so it does not cover the latest work.' : ''));
  }
  if (t.findings.length) {
    out.push(`Findings filed in all: ${findingsCell(t)}.`);
    for (const f of t.findings) out.push(`- ${f.id}: ${f.severity} ${f.kind}${f.path ? ` in ${code(f.path)}` : ''}`);
  }
  if (t.escalations.length) {
    out.push('', '**Escalations**');
    for (const e of t.escalations) out.push(`- ${e.id} (${e.type}, ${e.status.replace('_', ' ')}): ${e.summary}`);
  }
  out.push('');

  const c = t.cost;
  if (c && (c.actualUsd !== null || c.estimatedUsd !== null || c.tokens)) {
    const parts: string[] = [];
    if (c.actualUsd !== null) parts.push(`${usd(c.actualUsd)} reported by the API`);
    if (c.estimatedUsd !== null) parts.push(`${usd(c.estimatedUsd)} estimated`);
    if (c.tokens) parts.push(`${c.tokensEstimated ? '~' : ''}${c.tokens.toLocaleString('en-US')} tokens${c.tokensEstimated ? ' (estimated)' : ''}`);
    out.push(`**Cost**: ${parts.join(', ')}${c.models.length ? ` (${c.models.join(', ')})` : ''}.`, '');
  }
  return out;
}

/** Files and test changes listed under "Review these first"; the rest are counted. */
export const MAX_RISK_ROWS = 10;
const RISK_ICON = { high: '🔴 high', medium: '🟠 medium', low: '⚪ low' } as const;

function riskSection(pack: EvidencePack): string[] {
  const { summary, files } = pack.risk;
  const tests = testRiskRowsOf(pack.tasks);
  if (!files.length && !tests.length) return [];
  const flagged = files.filter((f) => f.level !== 'low');
  if (!flagged.length && !tests.length) {
    return [`**Risk**: all ${files.length} changed file${files.length === 1 ? ' is' : 's are'} low risk.`, ''];
  }
  const count = (level: RiskLevel) => summary[level] + tests.filter((r) => r.level === level).length;
  const shownTests = tests.slice(0, MAX_RISK_ROWS);
  const shown = flagged.slice(0, MAX_RISK_ROWS);
  const out = [
    `**Review these first** (${count('high')} high, ${count('medium')} medium, ${count('low')} low risk):`,
    '',
    '| Risk | File | Why |',
    '| :--- | :--- | :--- |',
    ...shownTests.map((r) => `| ${RISK_ICON[r.level]} | ${cell(r.place)} | ${cell(r.why)} |`),
    ...shown.map((f) => `| ${RISK_ICON[f.level]} (${f.score}) | ${code(f.path)} | ${cell(f.reasons.slice(0, 3).map((r) => r.text).join(' · '))}`
      + `${f.reasons.length > 3 ? ` · +${f.reasons.length - 3} more` : ''} |`),
  ];
  if (flagged.length > shown.length) out.push('', `${flagged.length - shown.length} more flagged file(s) are in \`nativ risk\`.`);
  if (tests.length > shownTests.length) {
    out.push('', `${tests.length - shownTests.length} more test change(s) are in the Tests block of each task.`);
  }
  out.push('');
  return out;
}

/** The pack as Markdown for a pull request description. Every line is passed through redaction. */
export function renderEvidenceMarkdown(pack: EvidencePack): string {
  const out = [
    `<!-- nativ-evidence v${pack.version} · ${pack.generatedAt} · ${pack.head ? pack.head.slice(0, 12) : 'no commit'} -->`,
    '## Evidence from nativ',
    '',
    '| Task | Status | Gate | Scope | Drift | Verifier | Cost |',
    '| :--- | :--- | :--- | :--- | :--- | :--- | :--- |',
    ...pack.tasks.map((t) => `| ${t.id}: ${cell(t.title)} | ${t.status} | ${gateCell(t)} | ${scopeCell(t)} | `
      + `${driftCell(t)} | ${verifierCell(t)} | ${costCell(t.cost)} |`),
    '',
  ];
  const b = pack.branch;
  if (b) {
    let line = `**Branch** compared with ${code(b.base)}: ${b.changed.length} changed file${b.changed.length === 1 ? '' : 's'}`;
    line += b.outside.length
      ? `, ${b.outside.length} that no listed task targets: ${fileList(b.outside)}.`
      : ', all targeted by the listed tasks.';
    out.push(line, '');
  }
  out.push(...riskSection(pack));
  const priced = pack.tasks.map((t) => t.cost?.actualUsd).filter((n): n is number => typeof n === 'number');
  if (priced.length) out.push(`Reported spend across ${priced.length} task${priced.length === 1 ? '' : 's'}: ${usd(priced.reduce((a, n) => a + n, 0))}.`, '');
  out.push('<details><summary>Per-task evidence</summary>', '');
  for (const t of pack.tasks) out.push(...taskSection(t));
  out.push('</details>', '', '_Generated by `nativ evidence` from the plan, the gate log and the activity log. '
    + 'nativ does not push or open pull requests._');
  return redactSecrets(out.join('\n'));
}
