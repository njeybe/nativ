// Judges a lesson against earlier first-try results, using the role and files each task had.
import fs from 'node:fs';
import path from 'node:path';
import {
  canonicalRole, type Learning, type LessonBaseline, UNKNOWN_BASELINE,
} from '../modules/learning/index.js';
import {
  lessonBaseline, readEvents, scoreTasksOf, scoresWithRollup, type BaselineTask,
} from '../modules/insights/index.js';
import {
  loadPlan, resolveState, statePath, type MasterPlan, type MasterPlanTask,
} from '../modules/state/index.js';

export type BaselineReader = (lesson: Pick<Learning, 'role' | 'files'>, before: string) => LessonBaseline;

interface TaskFacts {
  role: string | null;
  files: string[];
}

const NO_FACTS: TaskFacts = { role: null, files: [] };

/** Lesson and task roles compare in one form: canonical when known, else lower case. */
function roleKey(role: string | null | undefined): string | null {
  const trimmed = role?.trim();
  if (!trimmed) return null;
  return canonicalRole(trimmed) ?? trimmed.toLowerCase();
}

const factsOf = (task: MasterPlanTask): TaskFacts => ({
  role: roleKey(task.assignedSubagent),
  files: task.targetFiles ?? [],
});

/** Tasks of an archive file; a missing file or a broken one has no tasks with known facts. */
function archivedTasks(archiveDir: string, milestoneId: string): MasterPlanTask[] {
  const file = path.join(archiveDir, `${milestoneId}.json`);
  try {
    const tasks = JSON.parse(fs.readFileSync(file, 'utf8'))?.tasks;
    if (!Array.isArray(tasks)) throw new Error('it has no task list');
    return tasks;
  } catch (err: any) {
    if (err?.code === 'ENOENT') return [];
    process.stderr.write(
      `nativ: the archive of ${milestoneId} cannot be read (${err?.message}); its tasks have no known role or files.\n`,
    );
    return [];
  }
}

/** Role and files of every task in the plan, live or archived. */
function factsByTask(plan: MasterPlan, archiveDir: string): Map<string, TaskFacts> {
  const facts = new Map<string, TaskFacts>();
  for (const milestone of plan.milestones) {
    const tasks = milestone.archived
      ? archivedTasks(archiveDir, milestone.id)
      : milestone.tasks;
    for (const task of tasks) facts.set(task.id, factsOf(task));
  }
  return facts;
}

/** Earlier first-try results, each with the role and files the task had in the plan. */
function earlierTasks(root: string): BaselineTask[] {
  const plan = loadPlan(statePath(resolveState(root), 'plan'));
  if (!plan) return [];
  const facts = factsByTask(plan, statePath(resolveState(root), 'archiveDir'));
  const scores = scoresWithRollup(root, readEvents(root).events, scoreTasksOf(plan));
  return scores.filter((s) => s.attempts.length > 0).map((s) => {
    const known = facts.get(s.taskId) ?? NO_FACTS;
    return {
      role: known.role,
      files: known.files,
      finishedAt: s.attempts[s.attempts.length - 1].at,
      firstTry: s.firstTry,
    };
  });
}

/** The reader loads the earlier tasks on its first call and reuses them for later calls. */
export function baselineReader(root: string): BaselineReader {
  let history: BaselineTask[] | null = null;
  return (lesson, before) => {
    if (!history) history = earlierTasks(root);
    const role = roleKey(lesson.role) ?? undefined;
    return lessonBaseline(history, { role, files: lesson.files ?? [], before });
  };
}

/** Baseline stored with an approval. A rule has none, and an unreadable log must not block the approval. */
export function approvalBaseline(
  lesson: Pick<Learning, 'id' | 'role' | 'files' | 'rule'>,
  read: BaselineReader,
): LessonBaseline {
  if (lesson.rule) return UNKNOWN_BASELINE;
  try {
    return read(lesson, new Date().toISOString());
  } catch (err: any) {
    process.stderr.write(
      `nativ: the baseline of lesson ${lesson.id} cannot be read (${err?.message}); it is stored as unknown.\n`,
    );
    return UNKNOWN_BASELINE;
  }
}
