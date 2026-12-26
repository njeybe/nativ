import os from 'node:os';
import pc from 'picocolors';
import {
  skillsForTask, pluginSkillDirs, readAnswers, type TaskSkill, type AnswerRecord,
} from '../../modules/plan/index.js';
import { loadPlan } from '../../core/lock-manager.js';
import { isPlaceholderCheck, NO_REAL_CHECK, SET_CHECK_HINT } from '../../modules/state/index.js';
import { listTasks, nextTask, type ListResult, type NextParts, type ListParts } from '../../modules/app/index.js';
import { resolveSpecSlices, buildStyleSlice } from '../../modules/contracts/index.js';
import { taskEscalationHistory } from '../../governor/index.js';
import { resolveTaskRole } from '../../runner/task-role.js';
import type { SuggestedCheck } from '../../modules/gate/index.js';
import { packSuggestions, formatSuggestions } from './task-add.js';
import { workerBrief, catalogFor, type WorkerBrief } from '../../modules/execution/index.js';
import { getPlanPath, getRoleGuide, getRecommendedContractSlice } from './task-common.js';

const listParts: ListParts = {
  roleGuide: (t) => getRoleGuide(t.assignedSubagent),
  contractSlice: (t) => getRecommendedContractSlice(t.assignedSubagent),
};

const nextParts: NextParts = {
  ...listParts,
  specSlices: (root, refs) => resolveSpecSlices(root, refs),
  style: (root, task) => buildStyleSlice(root, task),
  priorEscalations: (root, taskId) => taskEscalationHistory(root, taskId),
  model: async (root, task) => (await resolveTaskRole(root, task)).model,
  brief: (root, taskId) => workerBrief(root, taskId),
};

/** Prints the plan-missing messages exactly as loadPlan does, and sets the exit code. */
function failNoPlan(targetDirArg?: string) {
  loadPlan(getPlanPath(targetDirArg).planPath);
  process.exitCode = 1;
}

export async function runTaskList(
  targetDirArg?: string,
  options: {
    available?: boolean;
    status?: string;
    milestone?: string;
    fastPath?: boolean;
    json?: boolean;
    /** JSON only: id, title, status, role, dependencies and files; leaves out long prose fields. */
    brief?: boolean;
  } = {}
) {
  const { targetDir } = getPlanPath(targetDirArg);
  const r = listTasks({ root: targetDir, ...options }, listParts);
  if (!r.ok) return failNoPlan(targetDirArg);
  if (options.json) {
    console.log(JSON.stringify(r.rows));
    return;
  }
  printList(r);
}

function printList(r: Extract<ListResult, { ok: true }>) {
  const results = r.items;
  console.log(pc.bold(pc.cyan(`\n📋 nativ Tasks: ${r.projectName}`)));
  console.log(pc.dim(`Overall Status: ${r.overallStatus.toUpperCase()} | Active Milestone: ${r.activeMilestoneId}\n`));

  if (results.length === 0) {
    console.log(pc.yellow('  No tasks match the specified filters.\n'));
    return;
  }

  const grouped = new Map<string, typeof results>();
  for (const item of results) {
    const key = `[${item.milestoneId}] ${item.milestoneName}`;
    if (!grouped.has(key)) {
      grouped.set(key, []);
    }
    grouped.get(key)!.push(item);
  }

  for (const [milestoneTitle, items] of grouped.entries()) {
    console.log(pc.bold(`🚩 Milestone ${milestoneTitle}`));
    for (const { task: t, isAvailable } of items) {
      let statusBadge = pc.gray('○ pending');
      if (t.status === 'completed') {
        statusBadge = pc.green('✔ completed');
      } else if (t.status === 'in_progress') {
        statusBadge = pc.yellow('▶ in_progress');
      } else if (t.status === 'blocked') {
        statusBadge = pc.red('✖ blocked');
      } else if (t.status === 'dropped') {
        statusBadge = pc.dim('⊘ dropped');
      }

      const readyBadge = isAvailable && t.status === 'pending' ? pc.bgGreen(pc.black(' READY ')) + ' ' : '';
      const fastBadge = t.fastPath ? pc.magenta('[fast path] ') : '';
      console.log(`  ${statusBadge} ${readyBadge}${fastBadge}${pc.bold(t.id)}: ${t.title}`);
      const depText = t.dependencies && t.dependencies.length > 0
        ? pc.dim(`deps: ${t.dependencies.join(', ')}`)
        : pc.dim('no deps');
      const filesText = t.targetFiles && t.targetFiles.length > 0 ? pc.cyan(t.targetFiles.join(', ')) : pc.dim('none');
      console.log(
        pc.dim(`    Agent: `) + pc.magenta(`[${t.assignedSubagent}]`)
          + pc.dim(` | ${depText} | Files: ${filesText}`),
      );
      if (t.notes) {
        console.log(pc.dim(`    Note: `) + (t.status === 'blocked' ? pc.red(t.notes) : pc.dim(t.notes)));
      }
    }
    console.log();
  }

  const completedCount = results.filter((r) => r.task.status === 'completed').length;
  const inProgressCount = results.filter((r) => r.task.status === 'in_progress').length;
  const pendingCount = results.filter((r) => r.task.status === 'pending').length;
  const blockedCount = results.filter((r) => r.task.status === 'blocked').length;
  const droppedCount = results.filter((r) => r.task.status === 'dropped').length;

  console.log(pc.dim(`Showing ${results.length} tasks: `) +
    pc.green(`${completedCount} completed`) + pc.dim(', ') +
    pc.yellow(`${inProgressCount} in progress`) + pc.dim(', ') +
    pc.gray(`${pendingCount} pending`) + pc.dim(', ') +
    pc.red(`${blockedCount} blocked`) +
    (droppedCount ? pc.dim(', ') + pc.dim(`${droppedCount} dropped`) : '') + '\n');
}

export async function runTaskNext(
  targetDirArg?: string,
  options: { json?: boolean; task?: string } = {},
) {
  const { targetDir } = getPlanPath(targetDirArg);
  const routing = { catalog: catalogFor(targetDir) };
  const r = await nextTask({ root: targetDir, json: options.json, taskId: options.task, routing }, nextParts);
  if (!r.ok && r.code === 'no_plan') return failNoPlan(targetDirArg);
  if (!r.ok) return printRefusal(r, options.json);
  if (r.state === 'ready') {
    const suggestions = readySuggestions(targetDir, r.task);
    const skills = skillsForTask(r.task, {
      projectRoot: targetDir,
      homeDir: os.homedir(),
      pluginSkillDirs: pluginSkillDirs(os.homedir(), targetDir),
    });
    const brief = await workerBrief(targetDir, r.task.id);
    const answers = readAnswers(targetDir, r.task.id);
    const checkWarning = placeholderWarning(r.task);
    if (options.json) console.log(JSON.stringify({
      status: 'ready', milestoneId: r.milestoneId, milestoneName: r.milestoneName,
      task: {
        ...r.taskJson,
        ...(suggestions ? { checkSuggestions: suggestions } : {}),
        ...(skills.length ? { skills } : {}),
        answers,
      },
      ...(checkWarning ? { checkWarning } : {}),
    }));
    else {
      printReady(r);
      if (checkWarning) console.log(pc.yellow(`  ⚠ ${checkWarning}\n`));
      printBrief(brief);
      printAnswers(answers);
      printTaskSkills(skills);
      printSuggestions(suggestions);
    }
    return;
  }
  if (planIsEmpty(getPlanPath(targetDirArg).planPath)) return printNoTasks(options.json);
  if (options.json) console.log(JSON.stringify(nextStatusJson(r)));
  else printNextState(r);
}

function printRefusal(r: { code: string; reason: string }, json?: boolean) {
  process.exitCode = 1;
  if (json) console.log(JSON.stringify({ status: 'refused', code: r.code, reason: r.reason }));
  else console.error(pc.red(`\n✖ ${r.reason}\n`));
}

/** A starter check on a code task; documentation and manual tasks need none. */
function placeholderWarning(task: { verificationCommand?: string; verificationKind?: string }): string | undefined {
  if (!isPlaceholderCheck(task.verificationCommand)) return undefined;
  if (task.verificationKind === 'docs' || task.verificationKind === 'manual') return undefined;
  return `${NO_REAL_CHECK}. ${SET_CHECK_HINT}`;
}

/** Suggestions only for a task with no check; null when it has one. */
function readySuggestions(root: string, task: { verificationCommand?: string; targetFiles: string[] }) {
  if (task.verificationCommand?.trim()) return null;
  return packSuggestions(root, task.targetFiles);
}

function printBrief(brief: WorkerBrief) {
  if (brief.worktree) console.log(pc.bold('  Worktree:          ') + pc.cyan(brief.worktree));
  for (const rule of brief.rules) console.log(pc.bold('  Rule:              ') + rule);
  console.log();
}

function printAnswers(answers: AnswerRecord[]) {
  if (answers.length === 0) return;
  console.log(pc.bold('  Past answers (already settled, do not ask again):'));
  for (const a of answers) {
    console.log(`    ${pc.yellow(a.question)} -> ${a.answer}`);
  }
  console.log();
}

function printTaskSkills(skills: TaskSkill[]) {
  if (skills.length === 0) return;
  console.log(pc.bold('  Skills to load (read the SKILL.md at the path):'));
  for (const s of skills) {
    console.log(`    ${pc.yellow(s.name)} (${s.source}, ${s.why}): ${s.description}`);
    console.log(pc.dim(`      ${s.path}`));
  }
  console.log();
}

function printSuggestions(suggestions: SuggestedCheck[] | null) {
  if (!suggestions || suggestions.length === 0) return;
  console.log(pc.bold('  Suggested checks (none set, not applied; change it with plan edit):'));
  for (const line of formatSuggestions(suggestions)) console.log(line);
  console.log();
}

const NO_TASKS_NEXT = [
  'nativ task quick "<goal>" --files "<glob>" --check "<command>"',
  'nativ task add ...',
];

function planIsEmpty(planPath: string) {
  const plan = loadPlan(planPath, { silent: true });
  return !plan || plan.milestones.every((m) => m.tasks.length === 0);
}

/** An empty plan is a normal state in light mode: exit 0 and say how to add work. */
function printNoTasks(json?: boolean) {
  if (json) {
    console.log(JSON.stringify({ ready: false, reason: 'NO_TASKS', next: NO_TASKS_NEXT }));
    return;
  }
  console.log(pc.bold(pc.yellow('\nNo tasks yet. Add one:')));
  for (const cmd of NO_TASKS_NEXT) console.log(`  ${cmd}`);
  console.log();
}

type NextOk = Extract<Awaited<ReturnType<typeof nextTask>>, { ok: true }>;

function nextStatusJson(r: NextOk) {
  if (r.state === 'all_done') return { status: 'all_milestones_completed', activeTask: null };
  if (r.state === 'ready') throw new Error('ready is not a status-only result');
  return {
    status: r.state === 'blocked' ? 'milestone_blocked' : 'waiting_dependencies',
    milestoneId: r.milestoneId,
    milestoneName: r.milestoneName,
    activeTask: null,
  };
}

function printNextState(r: NextOk) {
  if (r.state === 'all_done') {
    console.log(pc.bold(pc.green('\n🎉 All milestones and tasks are completed!\n')));
    console.log(pc.dim('Run `nativ status` to inspect final project statistics.\n'));
  } else if (r.state === 'blocked') {
    console.log(pc.bold(pc.red(`\n✖ Milestone [${r.milestoneId}] has blocked tasks.`)));
    console.log(pc.yellow('Run `nativ status` to review blockers.\n'));
  } else if (r.state === 'waiting') {
    console.log(pc.bold(pc.yellow(`\n⚠ Milestone [${r.milestoneId}] has no immediately executable tasks ` +
      'due to unresolved dependencies.\n')));
  }
}

function printReady(r: Extract<NextOk, { state: 'ready' }>) {
  const { task: targetTask, roleGuide, contractSlice, learnings, priorEscalations, style } = r;
  const activeMilestone = { id: r.milestoneId, name: r.milestoneName };
  const fastTag = targetTask.fastPath ? pc.cyan(' [FAST-PATH PRIORITY]') : '';
  const heading = `\n⚡ Next Executable Task in [${activeMilestone.id} - ${activeMilestone.name}]:`;
  console.log(pc.bold(pc.cyan(heading)) + fastTag);
  console.log(pc.bold(`\n  Task ID:           `) + pc.yellow(targetTask.id));
  console.log(pc.bold(`  Title:             `) + pc.white(targetTask.title));
  const statusText = targetTask.status === 'in_progress'
    ? pc.yellow('▶ in_progress')
    : pc.gray('○ pending');
  console.log(pc.bold(`  Status:            `) + statusText);
  if (targetTask.fastPath) {
    console.log(pc.bold(`  Track:             `) + pc.cyan('⚡ fast-path (prioritized execution)'));
  }
  console.log(
    pc.bold(`  Assigned Role:     `) + pc.magenta(`[${targetTask.assignedSubagent}]`)
      + pc.dim(` -> ${roleGuide}`),
  );
  console.log(pc.bold(`  JIT Contract Slice:`) + pc.green(` ${contractSlice}`));
  const filesLabel = targetTask.targetFiles.length > 0
    ? pc.cyan(targetTask.targetFiles.join(', '))
    : pc.dim('none specified');
  console.log(pc.bold(`  Target Files:      `) + filesLabel);
  console.log(pc.bold(`  Verification Cmd:  `) + pc.yellow(`\`${targetTask.verificationCommand || 'none'}\``));
  if (targetTask.dependencies && targetTask.dependencies.length > 0) {
    console.log(pc.bold(`  Dependencies:      `) + pc.dim(targetTask.dependencies.join(', ')));
  }
  if (targetTask.notes) {
    console.log(pc.bold(`  Notes:             `) + pc.red(targetTask.notes));
  }
  for (const l of learnings) {
    console.log(pc.bold(`  Learning:          `) + pc.white(`${l.id} ${l.insight}`));
  }
  for (const e of priorEscalations) {
    const outcome = e.resolutionNotes ? ` -> ${e.resolutionNotes}` : '';
    console.log(pc.bold(`  Past escalation:   `) + pc.white(`${e.id} ${e.status}: ${e.summary}${outcome}`));
  }
  if (style.text) {
    const indented = style.text.replace(/\n/g, '\n                     ');
    console.log(pc.bold(`  Code style:        `) + pc.white(indented));
  }
  for (const w of style.warnings) {
    console.log(pc.bold(`  Style warning:     `) + pc.yellow(w));
  }

  console.log(pc.dim('\n─── Quick CLI Actions ──────────────────────────────────────────'));
  console.log(pc.dim('  Start task:   ') + pc.white(`nativ task start ${targetTask.id}`));
  console.log(pc.dim('  Complete task:') + pc.white(`nativ task complete ${targetTask.id}`));
  console.log(pc.dim('  Block task:   ') + pc.white(`nativ task block ${targetTask.id} --reason "..."`));
  console.log(
    pc.dim('  Escalate task:')
      + pc.white(`nativ task escalate ${targetTask.id} --type schema_flaw --details "..."\n`),
  );
}

/** Ids of the lessons a task received, for the delivery record. */
export function learningsDelivered(learnings: Array<{ id: string }>): string[] {
  return learnings.map((l) => l.id);
}
