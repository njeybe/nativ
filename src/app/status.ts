// Status use case: progress across milestones as data or plain lines. Never prints.
import fs from 'node:fs';
import pc from 'picocolors';
import { resolveState, statePath } from '../modules/state/index.js';
import type { EscalationRecord, MasterPlan, StateLocation } from '../modules/state/index.js';
import { countedTasks, doneTaskIds, planStore } from '../modules/plan/index.js';
import type { QueueOwnsLoop } from './task-shared.js';
import { isPartEnabled, loadSettings } from '../modules/settings/index.js';
import {
  loadTelemetry, formatTelemetrySummary, recomputeTelemetrySummary,
} from '../modules/insights/index.js';
import type { Scorecard } from '../modules/insights/index.js';

export interface StatusOptions {
  telemetry?: boolean;
  json?: boolean;
  full?: boolean;
}

export interface StyleSummary {
  commit: string | null;
  behind: number | null;
  stale: boolean;
  pending: string[];
}

export interface StatusRun {
  /** Lines for stderr, printed before `lines`. */
  errors: string[];
  lines: string[];
  failed: boolean;
}

type Telemetry = ReturnType<typeof loadTelemetry>;

function archivedKept(a: { taskCount: number; droppedTaskIds?: string[] }): number {
  return a.taskCount - (a.droppedTaskIds?.length ?? 0);
}

function milestoneJson(m: MasterPlan['milestones'][number], activeId: string) {
  if (m.archived) {
    return {
      id: m.id,
      name: m.name,
      status: m.status,
      taskCount: archivedKept(m.archived),
      completedCount: archivedKept(m.archived),
      archived: true,
      summary: m.archived.summary,
    };
  }
  if (m.id === activeId) return m;
  return {
    id: m.id,
    name: m.name,
    status: m.status,
    taskCount: countedTasks(m.tasks).length,
    completedCount: m.tasks.filter((t) => t.status === 'completed').length,
    droppedCount: m.tasks.length - countedTasks(m.tasks).length,
  };
}

function buildStatusJson(plan: MasterPlan, telemetry: Telemetry, full: boolean) {
  const base = {
    projectName: plan.projectName,
    overallStatus: plan.overallStatus,
    activeMilestoneId: plan.activeMilestoneId,
  };
  if (full) {
    return { ...base, milestones: plan.milestones, telemetry: telemetry.summary, tasksTelemetry: telemetry.tasks };
  }
  const milestones = plan.milestones.map((m) => milestoneJson(m, plan.activeMilestoneId));
  return { ...base, milestones, telemetry: telemetry.summary };
}

function styleLine(s: StyleSummary): string {
  const at = s.commit ? `scanned at ${s.commit.slice(0, 7)}` : 'scanned outside git';
  const behind = s.behind === null ? '' : `, ${s.behind} commits behind HEAD`;
  const n = s.pending.length;
  const pending = n ? `; ${n} pending decisions (nativ style decide <rule> --follow nativ|codebase)` : '';
  return `Code style: ${at}${behind}${pending}`;
}

const BADGES: Record<string, (s: string) => string> = {
  completed: (s) => pc.green(`✔ ${s}`),
  in_progress: (s) => pc.yellow(`▶ ${s}`),
  blocked: (s) => pc.red(`✖ ${s}`),
  dropped: (s) => pc.dim(`⊘ ${s}`),
};

interface Counts {
  total: number;
  completed: number;
  dropped: number;
}

function taskLines(m: MasterPlan['milestones'][number], counts: Counts, lines: string[]): void {
  lines.push(pc.bold(`\n🚩 Milestone [${m.id}]: ${m.name} (${m.status})`));
  for (const t of m.tasks) {
    if (t.status !== 'dropped') counts.total++;
    if (t.status === 'completed') counts.completed++;
    if (t.status === 'dropped') counts.dropped++;
    const badge = BADGES[t.status] ? BADGES[t.status](t.status) : pc.gray('○ pending');
    lines.push(`  ${badge} ${pc.bold(t.id)}: ${t.title}`);
    lines.push(pc.dim(`    Agent: [${t.assignedSubagent}] | Verify: \`${t.verificationCommand || 'none'}\``));
    if (t.notes) lines.push(pc.red(`    Note: ${t.notes}`));
  }
}

function milestoneLines(plan: MasterPlan, lines: string[]): Counts {
  const counts: Counts = { total: 0, completed: 0, dropped: 0 };
  for (const m of plan.milestones) {
    if (!m.archived) {
      taskLines(m, counts, lines);
      continue;
    }
    // Archived work still counts, so progress does not drop after archiving.
    const kept = archivedKept(m.archived);
    counts.total += kept;
    counts.completed += kept;
    const line = `🚩 Milestone [${m.id}]: ${m.name} (archived, ${m.archived.taskCount} tasks)`;
    lines.push(pc.bold(`\n${line}`) + pc.dim(` - ${m.archived.summary}`));
  }
  return counts;
}

function textLines(plan: MasterPlan, telemetry: Telemetry, options: StatusOptions, style: StyleSummary | null) {
  const lines = [pc.bold(pc.cyan(`\n📊 AI Agent Workflow Status: ${plan.projectName}`))];
  const overall = plan.overallStatus.toUpperCase();
  lines.push(pc.dim(`Overall Status: ${overall} | Active Milestone: ${plan.activeMilestoneId}`));
  const counts = milestoneLines(plan, lines);
  const pct = counts.total > 0 ? Math.round((counts.completed / counts.total) * 100) : 0;
  lines.push(pc.bold(pc.cyan(`\n📈 Completion: ${counts.completed}/${counts.total} tasks (${pct}%)`)));
  if (counts.dropped > 0) lines.push(pc.dim(`   ${counts.dropped} dropped (not counted)`));
  if (style) lines.push(pc.dim(styleLine(style)) + '\n');
  if (options.telemetry || telemetry.summary.totalTasksCompleted > 0) {
    // Re-derive the summary in memory so it reflects current rates even before the next write.
    recomputeTelemetrySummary(telemetry);
    lines.push(formatTelemetrySummary(telemetry, { completedTasks: counts.completed }) + '\n');
  } else {
    lines.push(pc.dim('\nTip: Run `nativ status --telemetry` for full token, duration, and cost metrics.\n'));
  }
  return lines;
}

/** Status of the project at root. The style summary comes from the caller (contracts part). */
export function projectStatus(
  root: string,
  options: StatusOptions,
  styleSummary: (root: string) => StyleSummary | null,
): StatusRun {
  const state = resolveState(root);
  const planPath = statePath(state, 'plan');
  if (!fs.existsSync(planPath)) {
    return {
      errors: [pc.red(`\n✖ No .ai/master_plan.json found in: ${root}`)],
      lines: [pc.yellow('Run `nativ init` first to scaffold the environment.\n')],
      failed: true,
    };
  }
  try {
    const plan: MasterPlan = JSON.parse(fs.readFileSync(planPath, 'utf8'));
    const telemetry = loadTelemetry(statePath(state, 'telemetry'), plan.projectName);
    const style = styleSummary(root);
    if (options.json) {
      const json = { ...buildStatusJson(plan, telemetry, !!options.full), codeStyle: style };
      return { errors: [], lines: [JSON.stringify(json, null, 2)], failed: false };
    }
    return { errors: [], lines: textLines(plan, telemetry, options, style), failed: false };
  } catch (err: any) {
    const errors = [pc.red(`✖ Failed to read or parse .ai/master_plan.json: ${err.message}`)];
    return { errors, lines: [], failed: true };
  }
}

type Milestone = MasterPlan['milestones'][number];
type Step = [command: string, why: string];

function progress(milestones: Milestone[]): Counts {
  const counts: Counts = { total: 0, completed: 0, dropped: 0 };
  for (const m of milestones) {
    const kept = m.archived ? archivedKept(m.archived) : countedTasks(m.tasks).length;
    counts.total += kept;
    counts.completed += m.archived ? kept : m.tasks.filter((t) => t.status === 'completed').length;
  }
  return counts;
}

// Read strictly: a damaged file must not look like "no blockers".
function openEscalations(state: StateLocation): EscalationRecord[] {
  const file = statePath(state, 'escalations');
  const text = fs.existsSync(file) ? fs.readFileSync(file, 'utf8').trim() : '';
  if (!text) return [];
  const records: EscalationRecord[] = JSON.parse(text).escalations;
  return records.filter((e) => e.status === 'pending_review');
}

function nextSteps(plan: MasterPlan, escalations: number, parts: readonly string[], queued: boolean): Step[] {
  const tasks = plan.milestones.flatMap((m) => m.tasks);
  const blocked = tasks.find((t) => t.status === 'blocked');
  const running = tasks.find((t) => t.status === 'in_progress');
  const done = doneTaskIds(plan);
  const active = plan.milestones.find((m) => m.id === plan.activeMilestoneId && !m.archived);
  const open = active ? active.tasks.filter((t) => t.status === 'pending') : [];
  const ready = open.some((t) => (t.dependencies ?? []).every((d) => done.has(d)));
  const finished = !!active?.tasks.length && active.tasks.every((t) => done.has(t.id) || t.status === 'dropped');
  const steps: Step[] = [];
  if (blocked) steps.push([`nativ task show ${blocked.id}`, 'see why it is blocked']);
  if (escalations && isPartEnabled(parts, 'contracts')) steps.push(['nativ triage --all', 'sort escalations']);
  if (running) steps.push([`nativ task show ${running.id}`, 'see the task in progress']);
  if (queued) steps.push(['nativ run status', 'inspect the running queue']);
  else if (ready && isPartEnabled(parts, 'queue')) steps.push(['nativ run', 'start the queue']);
  else if (ready) steps.push(['nativ task next', 'see the next ready task']);
  if (finished) steps.push([`nativ verify --milestone ${active!.id}`, 'check the finished milestone']);
  steps.push(['nativ status', 'full progress'], ['nativ --help', 'everyday commands']);
  return steps;
}

function blockerLines(plan: MasterPlan, escalations: EscalationRecord[]): string[] {
  const blocked = plan.milestones.flatMap((m) => m.tasks).filter((t) => t.status === 'blocked');
  const lines = [
    ...blocked.map((t) => `  ${t.id} blocked: ${(t.notes || t.title).split('\n')[0]}`),
    ...escalations.map((e) => `  ${e.id} waiting on ${e.stage ?? 'architect'} (${e.taskId}): ${e.summary}`),
  ];
  return lines.length ? [pc.bold('Blockers:'), ...lines] : ['Blockers: none'];
}

function overviewLines(plan: MasterPlan, state: StateLocation, parts: readonly string[], queued: boolean): string[] {
  const escalations = openEscalations(state);
  const all = progress(plan.milestones);
  const lines = [
    pc.bold(pc.cyan(`nativ: ${plan.projectName}`)),
    `Overall: ${plan.overallStatus.replace('_', ' ')}, ${all.completed}/${all.total} tasks done`,
  ];
  const active = plan.milestones.find((m) => m.id === plan.activeMilestoneId);
  if (active) {
    const counts = progress([active]);
    lines.push(`Milestone ${active.id}: ${active.name}, ${counts.completed}/${counts.total} tasks done`);
  }
  const running = plan.milestones.flatMap((m) => m.tasks).filter((t) => t.status === 'in_progress');
  if (running.length) lines.push(pc.bold('In progress:'), ...running.map((t) => `  ${t.id}: ${t.title}`));
  lines.push(...blockerLines(plan, escalations), '', pc.bold('Next:'));
  const steps = nextSteps(plan, escalations.length, parts, queued);
  const width = Math.max(...steps.map(([command]) => command.length));
  lines.push(...steps.map(([command, why]) => `  ${command.padEnd(width)}  ${why}`));
  return lines;
}

function onboarding(root: string): string[] {
  return [
    `No nativ project in ${root}.`,
    '',
    pc.bold('Get started:'),
    '  nativ init     set up nativ here',
    '  nativ doctor   check the Claude Code integration',
    '  nativ --help   everyday commands',
  ];
}

/** Short read-only summary for bare `nativ`: progress, blockers and next actions. */
export function projectOverview(state: StateLocation, queueOwnsLoop?: QueueOwnsLoop): StatusRun {
  try {
    const root = state.projectRoot;
    const planPath = statePath(state, 'plan');
    if (state.mode === 'unmanaged') return { errors: [], lines: onboarding(root), failed: false };
    const plan = planStore.readPlan(root);
    if (!plan || !Array.isArray(plan.milestones) || !plan.projectName || !plan.overallStatus) {
      throw new Error(`Missing or invalid plan at ${planPath}`);
    }
    const parts = loadSettings(root).parts;
    const queued = isPartEnabled(parts, 'queue') && !!queueOwnsLoop?.(root);
    return { errors: [], lines: overviewLines(plan, state, parts, queued), failed: false };
  } catch (err: any) {
    const errors = [pc.red(`✖ Cannot read the project state: ${err.message}`)];
    return { errors, lines: ['Run nativ validate to check the project files.'], failed: true };
  }
}

/** One summary line over all groups; null when no task has an attempt. */
export function scorecardLine(card: Scorecard): string | null {
  const groups = card.groups.filter((g) => g.firstTry.of > 0);
  if (groups.length === 0) return null;
  const sum = (pick: (g: Scorecard['groups'][number]) => number) =>
    groups.reduce((n, g) => n + pick(g), 0);
  const passed = sum((g) => g.firstTry.passed);
  const of = sum((g) => g.firstTry.of);
  const gate = sum((g) => g.gate);
  const violations = sum((g) => g.violations.tasksWithAny);
  const findings = sum((g) => g.findings.high + g.findings.medium + g.findings.low);
  return `Scorecard: first try ${passed} of ${of}, gate problems ${gate}, ` +
    `violations ${violations}, findings ${findings}`;
}
