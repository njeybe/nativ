import path from 'node:path';
import pc from 'picocolors';
import { MasterPlanMilestone } from '../scanner/types.js';
import { assignableRoles } from '../modules/state/index.js';
import type { CommandHandler, CommandRecord, GroupSpec, OptionSpec } from './registry/types.js';
import { planStore } from '../modules/plan/index.js';
import { getPlanPath } from './task/task-common.js';
import { formatDuration, type VerifyTimeout } from '../core/verify-timeout.js';
import { archiveMilestone } from '../modules/app/index.js';
import {
  ArchiveRefusal,
  restoreMilestone,
  DEFAULT_SUITE_TIMEOUT_MS,
} from '../core/milestone-archive.js';

export interface MilestoneArchiveOptions {
  summary?: string;
  summaries?: string;
  check?: string;
  timeout?: number;
}

async function report<T>(work: () => Promise<T>, onDone: (result: T) => void): Promise<void> {
  try {
    onDone(await work());
  } catch (err: any) {
    if (!(err instanceof ArchiveRefusal)) throw err;
    console.error(pc.red(`\n✖ ${err.message}\n`));
    process.exitCode = 1;
  }
}

/** A timeout is not a failure: nothing moved, so the exit code stays 0. */
function printSuiteTimeout(limit: VerifyTimeout): void {
  const took = formatDuration(limit.ms);
  console.log(pc.yellow(
    `\nNot archived: the suite timed out after ${took} (limit from ${limit.source}). `
    + 'Nothing changed; run it again.\n',
  ));
}

export async function runMilestoneArchive(
  idList: string,
  targetDirArg: string | undefined,
  options: MilestoneArchiveOptions,
): Promise<void> {
  const targetDir = path.resolve(targetDirArg || process.cwd());
  const ids = idList.split(',').map((id) => id.trim()).filter(Boolean);
  const out = await archiveMilestone({
    root: targetDir,
    ids,
    summary: options.summary,
    summariesFile: options.summaries,
    check: options.check,
    timeout: options.timeout,
    onJob: (id) => process.stderr.write(`Test suite job: ${id}\n`),
  });
  if (!out.ok) {
    console.error(pc.red(`
✖ ${out.reason}
`));
    process.exitCode = 1;
    return;
  }
  if (out.timedOut) return printSuiteTimeout(out.timedOut);
  for (const m of out.archived) {
    console.log(pc.green(`
✔ Archived [${m.id}]: ${m.taskCount} tasks moved to ${m.file}`));
  }
  const stillActive = !out.archived.some((m) => m.id === out.activeMilestoneId);
  if (stillActive) console.log(pc.dim(`  Active milestone: ${out.activeMilestoneId}\n`));
  out.warnings.forEach((w) => console.log(pc.yellow(`⚠ ${w}`)));
}

export async function runMilestoneRestore(id: string, targetDirArg?: string): Promise<void> {
  const targetDir = path.resolve(targetDirArg || process.cwd());
  await report(
    () => restoreMilestone(targetDir, id),
    (result) => {
      console.log(pc.green(`\n✔ Restored [${result.id}]: ${result.taskCount} tasks are back\n`));
      result.warnings.forEach((w) => console.log(pc.yellow(`⚠ ${w}`)));
    },
  );
}

/** Why a milestone cannot become active, or null when it is open. */
function closedReason(m: MasterPlanMilestone): string | null {
  if (m.archived) return `Milestone ${m.id} is archived. Restore it first with: nativ milestone restore ${m.id}`;
  if (m.status === 'completed') return `Milestone ${m.id} is already completed, so it cannot be activated.`;
  return null;
}

function refuseActivate(message: string): string {
  console.error(pc.red(`\n✖ ${message}\n`));
  process.exitCode = 1;
  return message;
}

export async function runMilestoneActivate(id: string, targetDirArg?: string): Promise<void> {
  const wanted = id.trim();
  const { targetDir } = getPlanPath(targetDirArg);
  const picked: { milestone?: MasterPlanMilestone } = {};
  const result = await planStore.edit(targetDir, (plan) => {
    const target = plan.milestones.find((m) => m.id === wanted);
    if (!target) return refuseActivate(`Milestone "${wanted}" was not found.`);
    const problem = closedReason(target);
    if (problem) return refuseActivate(problem);
    plan.activeMilestoneId = target.id;
    plan.overallStatus = 'in_progress';
    picked.milestone = target;
    return null;
  });
  if (result.ok && picked.milestone) {
    console.log(pc.green(`\n✔ Active milestone is now [${picked.milestone.id}] ${picked.milestone.name}\n`));
  }
}

export const MILESTONE_GROUPS: GroupSpec[] = [
  { name: 'milestone', description: 'Move finished milestones out of .ai/master_plan.json and back' },
];

function milestoneRecord(id: string, usage: string, description: string, options: OptionSpec[],
  handler: CommandHandler): CommandRecord {
  return {
    id: `milestone.${id}`,
    cli: { path: ['milestone', id], usage, description, options },
    mcpTool: id === 'archive' ? 'milestone_archive' : null,
    humanOnly: false,
    roles: assignableRoles(),
    load: async () => handler,
  };
}

export const MILESTONE_RECORDS: CommandRecord[] = [
  milestoneRecord(
    'archive', 'archive <ids> [targetDir]',
    'Archive finished milestones (comma-separated ids) after the test suite passes',
    [
      { flags: '--summary <text>', help: 'What the milestone delivered (required for one milestone)' },
      { flags: '--summaries <file>', help: 'JSON file of milestone id to summary, for several milestones' },
      { flags: '--check <command>', help: 'Suite to run; saved as regressionCommand in .nativ/config.json' },
      {
        flags: '--timeout <ms>', help: `Suite timeout in ms (default ${DEFAULT_SUITE_TIMEOUT_MS})`,
        parser: (value: string) => parseInt(value),
      },
    ],
    runMilestoneArchive as CommandHandler,
  ),
  milestoneRecord(
    'restore', 'restore <id> [targetDir]', 'Put an archived milestone and its tasks back into the plan',
    [], runMilestoneRestore as CommandHandler,
  ),
  milestoneRecord(
    'activate', 'activate <id> [targetDir]',
    'Make an open milestone the active one that new tasks join', [], runMilestoneActivate as CommandHandler,
  ),
];
