// Add use case.
import path from 'node:path';
import { withPlanLock, isSubagentType, SUBAGENT_TYPES } from '../modules/state/index.js';
import { planStore } from '../modules/plan/index.js';
import { checkPlanChange } from '../modules/governance/index.js';
import { readEvents, suggestComplexity, historyFor, commandCovers } from '../modules/insights/index.js';
import type { SizeSuggestion, SizeRisk } from '../modules/insights/index.js';
import type { MasterPlan, MasterPlanTask } from '../modules/state/index.js';
import { PlanCheck } from './task-shared.js';
import { pathReasons, RISK_THRESHOLDS } from './risk.js';
import { missingJourneyWarning } from './journey-warning.js';
import { propertyHint } from './property-hint.js';
import { hasPlaywright } from '../modules/gate/index.js';
import { loadSettings } from '../modules/settings/index.js';
import {
  AddTaskOptions, AddResult, TaskAddResult, AddFailure, failAdd, pickMilestone, checkLinks,
  fileRetiresProposal, buildTask, checkAddOutcome,
} from './task-add-checks.js';

function riskOf(file: string, root: string): SizeRisk {
  const score = pathReasons(file, root).reduce((sum, r) => sum + r.weight, 0);
  if (score >= RISK_THRESHOLDS.high) return 'high';
  return score >= RISK_THRESHOLDS.medium ? 'medium' : 'low';
}

/** Prints the journey warning on stderr; a project without Playwright sees nothing new. */
function warnMissingJourney(targetDir: string, task: MasterPlanTask, options: AddTaskOptions): void {
  const warning = missingJourneyWarning(task.targetFiles ?? [], task.acceptanceMap);
  if (warning === null || options.origin === 'quick') return;
  if (hasPlaywright(targetDir)) console.error('Warning: ' + warning);
}

/** Prints the property suggestion on stderr; it never blocks and is off with acceptance mode off. */
function suggestPropertyCheck(targetDir: string, task: MasterPlanTask): void {
  if (loadSettings(targetDir).acceptance.mode === 'off') return;
  const hint = propertyHint(task.acceptanceCriteria ?? [], task.acceptanceMap);
  if (hint) console.error('Suggestion: ' + hint);
}

/** Size from the task's files, risk, past failures and findings, and its check. */
export function suggestTaskSize(root: string, plan: MasterPlan, task: MasterPlanTask): SizeSuggestion {
  const taskFiles = new Map<string, string[]>();
  for (const m of plan.milestones) {
    for (const t of m.tasks) if (t.id !== task.id) taskFiles.set(t.id, t.targetFiles ?? []);
  }
  const files = task.targetFiles ?? [];
  const history = historyFor(readEvents(root).events, taskFiles, files);
  return suggestComplexity({
    files: files.map((path) => ({
      path,
      risk: riskOf(path, root),
      covered: commandCovers(task.verificationCommand, path),
    })),
    ...history,
    hasCheck: task.verificationCommand.trim().length > 0,
  });
}

/**
 * Appends a task to the plan with an auto-incremented ID.
 * Routing: --milestone wins; otherwise fast-path tasks go to the fast-path milestone (created on
 * first use) and planned tasks to the active milestone. Completed milestones are reopened.
 */
export async function addTask(
  input: { title: string; root: string; options?: AddTaskOptions },
  deps: { planCheck: PlanCheck },
): Promise<AddResult> {
  const options = input.options ?? {};
  const outcomeProblem = checkAddOutcome(options);
  if (outcomeProblem) return outcomeProblem;
  const targetDir = path.resolve(input.root);
  const planPath = planStore.planStorePath(targetDir);
  type Outcome = AddFailure | { result: TaskAddResult; retiresTests: string[]; size: SizeSuggestion };
  const added = await withPlanLock(planPath, (plan, ctx): Outcome => {
    const abort = (f: AddFailure) => { ctx.abort(); return f; };
    if (!Array.isArray(plan.milestones)) {
      return abort(failAdd('INVALID_PLAN', '.ai/master_plan.json is missing its "milestones" array'));
    }
    const cleanTitle = (input.title ?? '').trim();
    if (!cleanTitle) return abort(failAdd('INVALID_TITLE', 'A task title is required'));
    const agent = (options.agent ?? 'backend').trim();
    if (!isSubagentType(agent)) {
      const expected = SUBAGENT_TYPES.join(', ');
      return abort(failAdd('INVALID_AGENT', `Unknown sub-agent "${agent}". Expected one of: ${expected}`));
    }
    const links = checkLinks(plan, options);
    if ('ok' in links) return abort(links);
    const picked = pickMilestone(plan, options);
    if ('ok' in picked) return abort(picked);
    const { milestone } = picked;
    if (milestone.archived) {
      const how = `Restore it first with: nativ milestone restore ${milestone.id}`;
      return abort(failAdd('MILESTONE_ARCHIVED', `Milestone ${milestone.id} is archived. ${how}`));
    }
    const built = buildTask(targetDir, plan, options, agent, cleanTitle, links);
    if ('ok' in built) return abort(built);
    const { task, retiresTests } = built;
    const size = suggestTaskSize(targetDir, plan, task);
    if (!task.complexity) task.complexity = size.complexity;
    milestone.tasks.push(task);
    const planRefusal = options.skipPlanCheck ? null : deps.planCheck(plan, task, targetDir);
    if (planRefusal) return abort(failAdd('PLAN_CHECK_FAILED', planRefusal));
    const retiresVerdict = retiresTests.length ? checkPlanChange(plan, task.id, { retiresTests }) : null;
    if (typeof retiresVerdict === 'string') return abort(failAdd('INVALID_RETIRES_TESTS', retiresVerdict));
    const reopenedMilestone = milestone.status === 'completed';
    if (reopenedMilestone) milestone.status = 'in_progress';
    if (plan.overallStatus === 'completed') plan.overallStatus = 'in_progress';
    const result: TaskAddResult = {
      task,
      milestoneId: milestone.id,
      milestoneName: milestone.name,
      createdMilestone: picked.created,
      reopenedMilestone,
    };
    return { result, retiresTests, size };
  });
  if (!added) return failAdd('no_plan', 'The plan could not be edited.');
  if ('ok' in added) return added;
  warnMissingJourney(targetDir, added.result.task, options);
  suggestPropertyCheck(targetDir, added.result.task);
  const retires = fileRetiresProposal(targetDir, added.result.task.id, added.retiresTests);
  return { ok: true, result: added.result, fastPath: options.fastPath === true, retires, size: added.size };
}
