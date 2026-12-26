// Records for the worktree commands.
import { record, type Fn } from './task.js';
import type { CommandRecord, OptionSpec } from './types.js';

const worktreeMod = () => import('../worktree.js');

const WORKTREE_JSON: OptionSpec = { flags: '--json', help: 'Output result as JSON' };

export const WORKTREE_RECORDS: CommandRecord[] = [
  record({
    id: 'worktree.create', path: ['worktree', 'create'], usage: 'create <taskId> [targetDir]',
    description: 'Create an isolated git worktree branch for a task with mounted .ai/ contracts',
    options: [WORKTREE_JSON],
    load: async () => (await worktreeMod()).runWorktreeCreate as Fn,
  }),
  record({
    id: 'worktree.list', path: ['worktree', 'list'], usage: 'list [targetDir]',
    description: 'List active agent git worktrees',
    options: [{ flags: '--json', help: 'Output worktree list as JSON' }],
    load: async () => (await worktreeMod()).runWorktreeList as Fn,
  }),
  record({
    id: 'worktree.merge', path: ['worktree', 'merge'], usage: 'merge <taskId> [targetDir]',
    description: 'Merge and cleanup an agent git worktree branch (Safe Merge Gatekeeper enforced)',
    options: [{ flags: '-f, --force', help: 'Bypass Safe Merge Gatekeeper checks' }, WORKTREE_JSON],
    load: async () => (await worktreeMod()).runWorktreeMerge as Fn,
  }),
  record({
    id: 'worktree.remove', path: ['worktree', 'remove'], usage: 'remove <taskId> [targetDir]',
    aliases: ['cleanup'],
    aliasReplacedBy: { cleanup: 'worktree remove' },
    description: 'Safely remove an agent worktree and discard its branch without merging',
    options: [{ flags: '-f, --force', help: 'Force removal of worktree and branch' }, WORKTREE_JSON],
    load: async () => (await worktreeMod()).runWorktreeRemove as Fn,
  }),
];
