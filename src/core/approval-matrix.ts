import type {
  Actor, ApprovalAction, ApprovalContext, Approver, ReviewGate,
} from './approval-types.js';

const PM_ACTIONS = new Set<ApprovalAction['kind']>([
  'contract-change', 'lesson', 'style-decision', 'escalation', 'worker-answer',
]);

const STEP_SEPARATOR = ' && ';
const SETUP_STEP = /^npm ci$|^npm --prefix ([A-Za-z0-9._\/-]+) ci$/;

// Setup steps that may sit in front of an unchanged check: `npm ci` or `npm --prefix <folder> ci`.
function isSetupStep(step: string): boolean {
  const match = SETUP_STEP.exec(step);
  if (match === null) return false;
  const folder = match[1];
  if (folder === undefined) return true;
  return !folder.startsWith('/') && !folder.startsWith('-') && !folder.includes('..');
}

// The old command unchanged, or followed by more `&&` steps.
function extendsOld(before: string, rest: string): boolean {
  if (rest === before) return true;
  return rest.startsWith(`${before}${STEP_SEPARATOR}`) && !/\|\||;|\|(?!\|)/.test(rest);
}

// A new command keeps the old one unchanged: setup steps may come first, more steps after.
function strengthens(oldCmd: string, newCmd: string): boolean {
  const before = oldCmd.trim();
  let rest = newCmd.trim();
  while (!extendsOld(before, rest)) {
    const cut = rest.indexOf(STEP_SEPARATOR);
    if (cut === -1 || !isSetupStep(rest.slice(0, cut))) return false;
    rest = rest.slice(cut + STEP_SEPARATOR.length);
  }
  return true;
}

function verifyApprover(ctx: ApprovalContext): Approver {
  if (ctx.oldCommand === undefined || ctx.newCommand === undefined) return 'human';
  return strengthens(ctx.oldCommand, ctx.newCommand) ? 'pm' : 'human';
}

/** Table 11.1: who approves an action. Unknown or guardrail actions go to the human. */
export function whoApproves(action: ApprovalAction, ctx: ApprovalContext = {}): Approver {
  if (action.kind === 'verify-command') return verifyApprover(ctx);
  if (action.kind === 'plan-change') return ctx.insideAgreement === false ? 'human' : 'pm';
  return PM_ACTIONS.has(action.kind) ? 'pm' : 'human';
}

/** True when the approver is allowed: same role and same id is self-approval. */
export function noSelfApproval(proposer: Actor, approver: Actor): boolean {
  return !(proposer.role === approver.role && proposer.id === approver.id);
}

/** A PM proposal goes to the architect on another model; others go to the matrix approver. */
export function reviewGateFor(
  proposer: Actor,
  action: ApprovalAction,
  ctx: ApprovalContext = {},
): ReviewGate {
  const approver = whoApproves(action, ctx);
  if (approver !== 'pm' || proposer.role !== 'pm') return { approver };
  return { approver: 'architect', notModel: ctx.pmModel };
}
