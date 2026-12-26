import { refuseHeadless, loadShippedPacks, suggestChecks } from '../../modules/gate/index.js';
import type { SuggestedCheck } from '../../modules/gate/index.js';
import { addTask, renderAdd } from '../../modules/app/index.js';
import type { RetiresOutcome } from '../../modules/app/index.js';
import type { SizeSuggestion } from '../../modules/insights/index.js';
import { printRendered } from './task-lifecycle.js';
import { getPlanPath, getRoleGuide, planCheckRefusal, TaskAddOptions, TaskAddResult } from './task-common.js';

// Old import paths keep working; the id helpers and types now live in the app module.
export { FAST_PATH_MILESTONE_NAME, generateNextTaskId, generateNextMilestoneId } from '../../modules/app/index.js';
export type { RetiresOutcome };

/**
 * Pack suggestions for the given files. A broken package.json is reported as a warning on
 * stderr naming the file; suggestions are advisory, so the command goes on without them.
 */
export function packSuggestions(root: string, files: string[]): SuggestedCheck[] {
  try {
    return suggestChecks(root, loadShippedPacks(), files);
  } catch (err) {
    console.error(`Warning: check suggestions skipped. ${(err as Error).message}`);
    return [];
  }
}

export function splitFiles(files?: string | string[]): string[] {
  const list = Array.isArray(files) ? files : (files ?? '').split(',');
  return list.map((f) => f.trim()).filter(Boolean);
}

export function formatSuggestions(suggestions: SuggestedCheck[]): string[] {
  return suggestions.map((s) => `  --verify "${s.command}"   (${s.pack}:${s.check}, ${s.kind})`);
}

/** Printed only; a suggestion is never applied to the task. */
function printVerifySuggestions(root: string, files?: string | string[]) {
  const lines = formatSuggestions(packSuggestions(root, splitFiles(files)));
  if (lines.length === 0) return;
  console.log('No --verify given. Suggested checks (not applied):');
  for (const line of lines) console.log(line);
}

const MAX_TARGET_FILES = 5;

function isBroadGlob(file: string): boolean {
  if (file === '*' || file.includes('**')) return true;
  return /^[^/]+\/\*$/.test(file);
}

/** Advisory size warning for a task's target files, or null when it looks small enough. */
export function taskSizeWarning(files: string[]): string | null {
  if (files.length > MAX_TARGET_FILES) {
    const n = files.length;
    return `Warning: task has ${n} target files (over ${MAX_TARGET_FILES}). Consider splitting the task.`;
  }
  const broad = files.find(isBroadGlob);
  if (!broad) return null;
  return `Warning: target file glob '${broad}' is very broad. Consider splitting the task.`;
}

/** Lines naming the suggested size; a planner-given size is kept and only compared. */
export function sizeLines(size: SizeSuggestion, given?: string): string[] {
  const planner = given?.trim().toLowerCase();
  const head = planner
    ? planner === size.complexity
      ? `Suggested size: ${size.complexity} (matches the size given: ${planner})`
      : `Suggested size: ${size.complexity} (size given, kept: ${planner})`
    : `Suggested size: ${size.complexity} (stored as complexity)`;
  return [head, ...size.reasons.map((r) => `  - ${r}`)];
}

/** Appends a task to the plan; the use case decides, this prints. */
export async function runTaskAdd(
  title: string,
  targetDirArg?: string,
  options: TaskAddOptions & {
    verifyTimeout?: number;
    fixes?: string | string[];
    retiresTests?: string | string[];
    change?: string;
    acceptanceMap?: string;
    outcome?: string;
    expected?: string;
    milestoneOutcome?: string;
  } = {},
): Promise<(TaskAddResult & { retires?: RetiresOutcome }) | null> {
  if (options.skipPlanCheck && refuseHeadless('nativ task add --skip-plan-check')) return null;
  const { targetDir } = getPlanPath(targetDirArg);
  const out = await addTask({ title, root: targetDir, options }, { planCheck: planCheckRefusal });
  printRendered(renderAdd(out, options.json === true, getRoleGuide));
  if (!out.ok) return null;
  const sizeWarning = taskSizeWarning(splitFiles(options.files));
  if (sizeWarning) console.error(sizeWarning);
  if (out.size && !options.json) for (const line of sizeLines(out.size, options.complexity)) console.log(line);
  if (!options.verify && !options.json) printVerifySuggestions(targetDir, options.files);
  return out.retires ? { ...out.result, retires: out.retires } : out.result;
}
