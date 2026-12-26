import { z } from 'zod';
import {
  worktreeCreate,
  worktreeList,
  worktreeMerge,
  worktreeRemove,
  type WorktreeOutcome,
} from '../modules/execution/index.js';
import { resolveProjectRoot } from '../modules/state/index.js';
import { shrinkMergedTask } from '../modules/app/index.js';
import { captureOutput } from './capture.js';
import type { ToolContext } from './tools-parts.js';

// Prints the action's lines; the capture turns them into the tool text.
async function show<T>(pending: Promise<WorktreeOutcome<T>>): Promise<T> {
  const outcome = await pending;
  outcome.lines.forEach((l) => (l.err ? console.error(l.text) : console.log(l.text)));
  if (outcome.failed) process.exitCode = 1;
  return outcome.result;
}

// A merge into the main checkout can fix violations, so the baseline shrinks after it.
async function mergeWorktree(taskId: string, targetDir: string, force?: boolean): Promise<void> {
  const result = await show(worktreeMerge(taskId, targetDir, { force, json: true }));
  if (result?.merged) await shrinkMergedTask(resolveProjectRoot(targetDir), taskId);
}

export function registerWorktreeTools({ targetDir, registerNativTool }: ToolContext): void {
  registerNativTool(
    'worktree_create',
    {
      description: 'Create an isolated Git worktree branch for a task with mounted .ai/ contracts (JSON).',
      inputSchema: {
        taskId: z.string().min(1).describe('Task ID, e.g. task-12'),
      },
    },
    ({ taskId }) => captureOutput(() => show(worktreeCreate(taskId, targetDir, { json: true }))),
  );

  registerNativTool(
    'worktree_list',
    {
      description: 'List active agent Git worktrees and their branch mapping (JSON).',
      inputSchema: {},
    },
    () => captureOutput(() => show(worktreeList(targetDir, { json: true }))),
  );

  registerNativTool(
    'worktree_merge',
    {
      description: 'Merge an agent worktree branch into the base branch (enforces Safe Merge Gatekeeper unless ' +
        'force is true).',
      inputSchema: {
        taskId: z.string().min(1).describe('Task ID, e.g. task-12'),
        force: z.boolean().optional().describe('Bypass Safe Merge Gatekeeper checks'),
      },
    },
    ({ taskId, force }) => captureOutput(() => mergeWorktree(taskId, targetDir, force)),
  );

  registerNativTool(
    'worktree_remove',
    {
      description: 'Safely remove an agent worktree and discard its branch without merging.',
      inputSchema: {
        taskId: z.string().min(1).describe('Task ID, e.g. task-12'),
        force: z.boolean().optional().describe('Force removal'),
      },
    },
    ({ taskId, force }) => captureOutput(() => show(worktreeRemove(taskId, targetDir, { force, json: true }))),
  );
}
