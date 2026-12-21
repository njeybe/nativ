// Task read use cases: list and show. They return data and never print or exit.
import fs from 'node:fs';
import path from 'node:path';
import { loadPlan, resolveState, statePath } from '../modules/state/index.js';
import type { MasterPlan, MasterPlanTask } from '../modules/state/index.js';
import { doneTaskIds } from '../modules/plan/index.js';
import { currentProof, gapsFirst, type ProofCriterion } from '../modules/gate/index.js';
import { refused, type Refused } from './task-shared.js';

export * from './task-read-next.js';

export interface ListInput {
  root: string;
  available?: boolean;
  status?: string;
  milestone?: string;
  fastPath?: boolean;
  /** Short rows (id, title, status, role, files) instead of every task field. */
  brief?: boolean;
}

export interface ListParts {
  roleGuide: (task: MasterPlanTask) => string;
  contractSlice: (task: MasterPlanTask) => string;
}

export interface ListItem {
  task: MasterPlanTask;
  milestoneId: string;
  milestoneName: string;
  isAvailable: boolean;
}

export type ListResult =
  | Refused
  | {
      ok: true;
      projectName: string;
      overallStatus: string;
      activeMilestoneId: string;
      items: ListItem[];
      /** The rows the --json output prints. */
      rows: Record<string, unknown>[];
    };

function planOf(root: string) {
  const planPath = statePath(resolveState(path.resolve(root)), 'plan');
  const plan = loadPlan(planPath, { silent: true });
  return { planPath, plan };
}

function briefRow(t: MasterPlanTask, milestoneId: string, isAvailable: boolean) {
  return {
    id: t.id,
    title: t.title,
    status: t.status,
    role: t.assignedSubagent,
    milestoneId,
    isAvailable,
    ...(t.dependencies?.length ? { dependencies: t.dependencies } : {}),
    ...(t.targetFiles?.length ? { targetFiles: t.targetFiles } : {}),
    ...(t.fastPath ? { fastPath: true } : {}),
    ...(t.status === 'blocked' && t.notes ? { notes: t.notes } : {}),
    ...(t.drop ? { drop: t.drop } : {}),
  };
}

function matchesMilestone(m: { id: string; name: string }, filter?: string) {
  if (!filter) return true;
  return m.id === filter || m.name.toLowerCase().includes(filter.toLowerCase());
}

export function listTasks(input: ListInput, parts: ListParts): ListResult {
  const { planPath, plan } = planOf(input.root);
  if (!plan) return refused('no_plan', `No usable plan at ${planPath}`);
  const done = doneTaskIds(plan);
  const items: ListItem[] = [];
  for (const m of plan.milestones) {
    if (!matchesMilestone(m, input.milestone)) continue;
    for (const t of m.tasks) {
      const depsDone = (t.dependencies || []).every((d) => done.has(d));
      const isAvailable = (t.status === 'pending' || t.status === 'in_progress') && depsDone;
      if (input.available && !isAvailable) continue;
      if (input.status && t.status !== input.status) continue;
      if (input.fastPath && t.fastPath !== true && m.fastPath !== true) continue;
      items.push({ task: t, milestoneId: m.id, milestoneName: m.name, isAvailable });
    }
  }
  const rows = items.map(({ task, milestoneId, milestoneName, isAvailable }) =>
    input.brief
      ? briefRow(task, milestoneId, isAvailable)
      : {
          ...task,
          milestoneId,
          milestoneName,
          isAvailable,
          roleGuide: parts.roleGuide(task),
          contractSlice: parts.contractSlice(task),
        },
  );
  const { projectName, overallStatus, activeMilestoneId } = plan;
  return { ok: true, projectName, overallStatus, activeMilestoneId, items, rows };
}

export interface ShowInput { root: string; taskId: string }
export type ShowResult =
  | Refused
  | {
      ok: true;
      task: MasterPlanTask;
      milestoneId: string;
      archived: boolean;
      /** Each criterion with its proof, gaps first; the same list as the evidence pack. */
      criteria: ProofCriterion[];
      json: Record<string, unknown>;
    };

function readFromArchive(root: string, plan: MasterPlan, taskId: string) {
  const milestone = plan.milestones.find((m) => m.archived?.taskIds.includes(taskId));
  if (!milestone?.archived) return null;
  const archiveDir = statePath(resolveState(root), 'archiveDir');
  const file = path.join(archiveDir, `${milestone.id}.json`);
  const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
  const task = (saved.tasks as MasterPlanTask[]).find((t) => t.id === taskId);
  if (!task) throw new Error(`${milestone.archived.file} has no task ${taskId}`);
  return { task, milestoneId: milestone.id };
}

function findAnywhere(root: string, plan: MasterPlan, taskId: string) {
  for (const m of plan.milestones) {
    const task = m.tasks.find((t) => t.id === taskId);
    if (task) return { task, milestoneId: m.id, archived: false };
  }
  const found = readFromArchive(root, plan, taskId);
  return found && { ...found, archived: true };
}

/** One task from the plan or, when archived, from its archive file. */
export function showTask(input: ShowInput): ShowResult {
  const root = path.resolve(input.root);
  const { planPath, plan } = planOf(root);
  if (!plan) return refused('no_plan', `No usable plan at ${planPath}`);
  const { taskId } = input;
  let found;
  try {
    found = findAnywhere(root, plan, taskId);
  } catch (err: any) {
    return refused('archive_unreadable', `The archive of task [${taskId}] cannot be read: ${err.message}`);
  }
  if (!found) {
    return refused('not_found', `Task [${taskId}] not found in .ai/master_plan.json`);
  }
  const criteria = gapsFirst(currentProof(root, found.task).criteria);
  const json = { ...found.task, milestoneId: found.milestoneId, archived: found.archived, criteria };
  return { ok: true, ...found, criteria, json };
}
