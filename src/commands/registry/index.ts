// The full command list in the order the CLI shows it, and the group descriptions.
import { MILESTONE_GROUPS, MILESTONE_RECORDS } from '../milestone.js';
import {
  CORE_FIRST_RECORDS,
  CORE_GROUPS,
  CORE_MID_RECORDS,
  DEV_RECORDS,
  MCP_ONLY_RECORDS,
  STUDIO_RECORDS,
} from './core.js';
import { HOOK_RECORDS } from './hook.js';
import { LEARN_RECORDS, PLAN_GROUPS, PLAN_RECORDS, STYLE_RECORDS } from './plan.js';
import {
  CHECK_RECORDS,
  DESIGN_RECORDS,
  CONTRACT_RECORDS,
  EVIDENCE_RECORDS,
  DIGEST_RECORDS,
  NOTIFY_RECORDS,
  PROFILE_RECORDS,
  REVIEW_GROUPS,
  REVIEW_RECORDS,
  TEST_RECORDS,
  TRIAGE_RECORDS,
} from './review.js';
import {
  DB_RECORDS,
  MCP_RECORDS,
  QUEUE_RECORDS,
  RUNS_RECORDS,
  RUN_GROUPS,
  SHORTCUT_RECORDS,
} from './run.js';
import {
  ESCALATION_RECORDS,
  FINDING_RECORDS,
  VERDICT_RECORDS,
  TASK_GROUPS,
  TASK_RECORDS,
} from './task.js';
import { WORKTREE_RECORDS } from './worktree.js';
import type { CommandRecord, GroupSpec } from './types.js';

export const ALL_GROUPS: GroupSpec[] = [
  ...CORE_GROUPS, ...MILESTONE_GROUPS, ...PLAN_GROUPS, ...REVIEW_GROUPS, ...RUN_GROUPS, ...TASK_GROUPS,
];

// Top-level command order matters: it is the order of `nativ --help`.
export const ALL_RECORDS: CommandRecord[] = [
  ...CORE_FIRST_RECORDS,
  ...PROFILE_RECORDS,
  ...TASK_RECORDS,
  ...MILESTONE_RECORDS,
  ...CHECK_RECORDS,
  ...DESIGN_RECORDS,
  ...CONTRACT_RECORDS,
  ...EVIDENCE_RECORDS,
  ...FINDING_RECORDS,
  ...VERDICT_RECORDS,
  ...CORE_MID_RECORDS,
  ...QUEUE_RECORDS,
  ...SHORTCUT_RECORDS,
  ...LEARN_RECORDS,
  ...PLAN_RECORDS,
  ...ESCALATION_RECORDS,
  ...STYLE_RECORDS,
  ...REVIEW_RECORDS,
  ...DIGEST_RECORDS,
  ...RUNS_RECORDS,
  ...HOOK_RECORDS,
  ...WORKTREE_RECORDS,
  ...DB_RECORDS,
  ...STUDIO_RECORDS,
  ...DEV_RECORDS,
  ...TEST_RECORDS,
  ...TRIAGE_RECORDS,
  ...NOTIFY_RECORDS,
  ...MCP_RECORDS,
  ...MCP_ONLY_RECORDS,
];
