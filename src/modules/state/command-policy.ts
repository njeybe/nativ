// Command facts shared by the deny list, the MCP server and Studio. Plain data: no imports.

// Commands only a person may run, in the order of the Claude deny list.
export const HUMAN_ONLY_COMMANDS: string[] = [
  'task unlock',
  'learn approve',
  'learn reject',
  'plan approve',
  'plan reject',
  'plan agree',
  'plan features',
  'plan modules',
  'style decide',
  'digest undo',
  'digest seen',
  'db sync',
  'forget',
  'unsetup',
  'delegate grant',
  'delegate revoke',
];

// Options only a person may pass, on a command an agent may otherwise run.
export const HUMAN_ONLY_OPTIONS: { command: string; flag: string }[] = [
  { command: 'task complete', flag: '--no-verify' },
  { command: 'migrate', flag: '--remove-old' },
  { command: 'models', flag: '--disconnect' },
];

// Command record id to the MCP tool name registered in the server, without the nativ_ prefix.
export const MCP_TOOLS: Record<string, string> = {
  'init': 'init',
  'doctor': 'doctor',
  'status': 'status',
  'validate': 'validate',
  'verify': 'verify',
  'bench': 'bench',
  'task.list': 'task_list',
  'task.add': 'task_add',
  'task.next': 'task_next',
  'task.show': 'task_show',
  'task.start': 'task_start',
  'task.complete': 'task_complete',
  'task.reclaim': 'task_reclaim',
  'task.block': 'task_block',
  'task.escalate': 'task_escalate',
  'task.propose-patch': 'task_propose_patch',
  'milestone.archive': 'milestone_archive',
  'finding.add': 'finding_add',
  'verdict': 'verdict',
  'scorecard': 'scorecard',
  'queue.stop': 'queue_stop',
  'queue.status': 'queue_status',
  'learn.propose': 'learn_propose',
  'plan.propose': 'plan_propose',
  'review': 'review',
  'digest.list': 'digest',
  'worktree.create': 'worktree_create',
  'worktree.list': 'worktree_list',
  'worktree.merge': 'worktree_merge',
  'worktree.remove': 'worktree_remove',
  'db.status': 'db_status',
  'db.inspect': 'db_inspect',
  'db.diff': 'db_diff',
  'test.gen': 'test_gen',
  'contract.diff': 'contract_diff',
  'evidence': 'evidence',
  'risk': 'risk',
  'check.instructions': 'check_instructions',
  'triage': 'triage',
  'inbox': 'inbox',
  'decide': 'decide',
};

// Studio palette rows for commands that live in the terminal: [command, search words].
export const PALETTE_COMMANDS: [string, string][] = [
  ['nativ watch', 'watch live agents activity runs'],
  ['nativ runs list', 'runs list history transcripts'],
  ['nativ scorecard', 'scorecard full team totals first try'],
  ['nativ scorecard --by role', 'scorecard by role team totals'],
  ['nativ bench', 'bench benchmark speed tests'],
];
