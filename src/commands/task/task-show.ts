import pc from 'picocolors';
import { loadPlan } from '../../core/lock-manager.js';
import { showTask, suggestTaskSize } from '../../modules/app/index.js';
import { describeOverrides, verifyRunsOf } from '../../modules/app/index.js';
import { readEvents } from '../../modules/insights/index.js';
import { workerBrief } from '../../modules/execution/index.js';
import { sizeLines } from './task-add.js';
import { getPlanPath } from './task-common.js';
import { archivedTaskMessage, findArchivedMilestoneId } from '../../modules/plan/index.js';

export { archivedTaskMessage, findArchivedMilestoneId };

export interface TaskShowOptions {
  json?: boolean;
}

/** Prints one task from the plan or, when archived, from its archive file. */
export async function runTaskShow(taskId: string, targetDirArg?: string, options: TaskShowOptions = {}) {
  const { targetDir, planPath } = getPlanPath(targetDirArg);
  const found = showTask({ root: targetDir, taskId });
  if (!found.ok && found.code === 'no_plan') {
    loadPlan(planPath);
    process.exitCode = 1;
    return;
  }
  if (!found.ok) {
    console.error(pc.red(`\n✖ ${found.reason}\n`));
    process.exitCode = 1;
    return;
  }
  const brief = await workerBrief(targetDir, taskId);
  const { task } = found;
  const mine = readEvents(targetDir).events.filter((e) => e.task?.id === task.id);
  const overrides = describeOverrides(task.overrides ?? [], verifyRunsOf(mine));
  if (options.json) {
    const withOverrides = overrides.length ? { overrides } : {};
    console.log(JSON.stringify({ ...found.json, ...withOverrides, ...brief }, null, 2));
    return;
  }
  const plan = found.archived ? null : loadPlan(planPath, { silent: true });
  const size = plan ? suggestTaskSize(targetDir, plan, task) : null;
  const where = found.archived ? `${found.milestoneId}, archived` : found.milestoneId;
  console.log(pc.bold(pc.cyan(`\n[${task.id}] ${task.title}`)) + pc.dim(` (${where})`));
  console.log(`  Status: ${task.status} | Agent: ${task.assignedSubagent}`);
  console.log(`  Verify: \`${task.verificationCommand || 'none'}\``);
  if (task.drop) {
    const by = task.drop.replacedBy ? ` | Replaced by: ${task.drop.replacedBy}` : '';
    console.log(`  Dropped: ${task.drop.reason}${by} | Change: ${task.drop.changeId}`);
  }
  for (const o of overrides) {
    console.log(pc.yellow(`  Override: ${o.action} at ${o.at} lifted ${o.lifted}; gate after: ${o.gateAfter}`));
  }
  if (task.dependencies?.length) console.log(`  Depends on: ${task.dependencies.join(', ')}`);
  if (task.targetFiles?.length) console.log(`  Files: ${task.targetFiles.join(', ')}`);
  if (size) for (const line of sizeLines(size, task.complexity)) console.log(`  ${line}`);
  if (found.criteria.length) {
    console.log('\n  Acceptance criteria:');
    for (const c of found.criteria) {
      const stale = c.stale ? ' (stale)' : '';
      console.log(`    ${c.id}  ${c.outcome}${stale}  ${c.text}`);
      if (c.outcome !== 'passed') console.log(pc.dim(`      ${c.reason}`));
    }
  }
  if (task.description) console.log(`\n${task.description}`);
  if (task.notes) console.log(pc.dim(`\nNotes: ${task.notes}`));
  if (brief.worktree) console.log(pc.bold('\n  Worktree: ') + pc.cyan(brief.worktree));
  for (const rule of brief.rules) console.log(pc.bold('  Rule: ') + rule);
  console.log('');
}
