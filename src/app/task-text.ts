// Text for the task actions, shared by the CLI and the MCP tools. It builds lines, the caller
// prints them and sets the exit code from `failed`. Only renderStart and takeInboxLines touch disk.
import fs from 'node:fs';
import pc from 'picocolors';
import { inboxAgentKey, takeInboxMessages } from '../modules/governance/index.js';
import { resolveMainRoot, resolveState, worktreeDirFor } from '../modules/state/index.js';
import type { SubagentType } from '../modules/state/index.js';
import type { BlockResult } from './task-block.js';
import type { StartResult } from './task-start.js';
import type { CompleteInfo, CompleteResult, VerificationNote } from './task-shared.js';
import type { VerifyFailure, IntegrityRefusal } from './task-shared.js';
import type { ReclaimResult } from './task-reclaim.js';
import type { EscalateResult } from './task-escalate.js';
import type { AddResult } from './task-add-checks.js';

export interface TextLine { text: string; err?: boolean }
export interface Rendered { lines: TextLine[]; failed: boolean }

const out = (text: string): TextLine => ({ text });
const err = (text: string): TextLine => ({ text, err: true });
const refusal = (reason: string): Rendered => ({ lines: [err(pc.red(`\n✖ ${reason}\n`))], failed: true });

/** Owner messages not yet seen; each is returned once. */
export function takeInboxLines(root: string, agent?: string): TextLine[] {
  const mainRoot = resolveMainRoot(root);
  return takeInboxMessages(mainRoot, inboxAgentKey(agent), 'task-cli').map((line) => out(pc.cyan(line)));
}

export function renderStart(
  result: StartResult,
  taskId: string,
  root: string = process.cwd(),
): Rendered {
  if (!result.ok) return refusal(result.reason);
  const text = pc.green(`\n✔ Task [${pc.bold(taskId)}] marked as `) + pc.yellow('▶ in_progress');
  const lines = [out(text)];
  const worktree = worktreeDirFor(resolveState(root), taskId);
  if (fs.existsSync(worktree)) lines.push(out(pc.dim(`  Worktree: ${worktree}`)));
  for (const o of result.overlaps ?? []) {
    const who = o.claimedBy ? ` (claimed by ${o.claimedBy})` : '';
    lines.push(out(pc.yellow(`  ⚠ Overlaps in-progress task [${o.taskId}]${who} on ${o.targets.join(', ')}. `
      + 'Writes into files another session\'s task holds are refused; finish one task first or split the files.')));
  }
  lines.push(out(''));
  return { lines, failed: false };
}

function blockLines(result: BlockResult): TextLine[] {
  if (!result.ok) return refusal(result.reason).lines;
  return [
    out(pc.yellow(`\n⚠ Task [${pc.bold(result.taskId)}] marked as `) + pc.red('✖ blocked')),
    out(pc.dim(`  Reason: ${result.reason}\n`)),
  ];
}

export function renderBlock(result: BlockResult): Rendered {
  return { lines: blockLines(result), failed: !result.ok };
}

function milestoneLines(m: { id: string; next?: { id: string; name: string } }): TextLine[] {
  const lines = [out(pc.green(`\n🏁 Milestone [${pc.bold(m.id)}] completed!`))];
  if (m.next) lines.push(out(pc.cyan(`▶ Active milestone advanced to: [${m.next.id}] ${m.next.name}`)));
  else lines.push(out(pc.bold(pc.green('🎉 All project milestones completed!'))));
  return lines;
}

/** What ran before the outcome: the guard override, the check and the test review lines. */
function infoLines(info: CompleteInfo): TextLine[] {
  const lines: TextLine[] = [];
  const o = info.integrityOverride;
  if (o) {
    lines.push(out(pc.yellow(`\n⚠ Test-integrity violations overridden via --no-verify for [${o.taskId}]:`)));
    o.details.forEach((d) => lines.push(out(pc.yellow(`    • ${d}`))));
  }
  const v = info.verification;
  if (v) lines.push(...verificationLines(v, info.propertyHint));
  // Shown once, after the check, whichever kind of check ran.
  for (const text of info.testReview ?? []) lines.push(out(pc.yellow(`  ⚠ ${text}`)));
  return lines;
}

/** The check's line and what follows it: its warnings, static text and a suggestion. */
function verificationLines(v: VerificationNote, propertyHint?: string): TextLine[] {
  const lines: TextLine[] = [];
  if (v.kind === 'bypassed') {
    lines.push(out(pc.yellow(`\n⚠ Verification skipped via --no-verify for [${v.taskId}]`)));
  } else if (v.kind === 'skipped') {
    if (v.warn) lines.push(out(pc.yellow(`\n⚠ ${v.warn}`)));
    lines.push(out(pc.dim(`\n○ Verification skipped: no verification command specified for [${v.taskId}]`)));
    for (const w of v.warnings ?? []) lines.push(out(pc.yellow(`  ⚠ ${w}`)));
    if (v.staticText) lines.push(err(v.staticText));
  } else {
    lines.push(out(pc.green(`\n✔ Verification passed (${v.elapsed}s, isolation: ${v.isolation}): `) +
      pc.yellow(`\`${v.command}\``)));
    for (const w of v.warnings) lines.push(out(pc.yellow(`  ⚠ ${w}`)));
    if (v.staticText) lines.push(err(v.staticText));
    if (v.acceptanceText) lines.push(err(v.acceptanceText));
    if (propertyHint) lines.push(out(pc.dim(`  Suggestion: ${propertyHint}`)));
  }
  return lines;
}

function integrityLines(i: IntegrityRefusal): TextLine[] {
  const lines = [err(pc.red(`\n✖ Task [${pc.bold(i.taskId)}] cannot complete: ${i.message}`))];
  i.findings.forEach((f) => lines.push(err(pc.red(`    • [${f.rule}] ${f.detail}`))));
  lines.push(err(pc.dim(`  Compared against ${i.comparedTo} (${i.baselineRef}).`)));
  lines.push(err(pc.yellow(`  Circuit Breaker: ${i.failures}/${i.maxThreshold} failures`)));
  if (!i.tripped) {
    lines.push(err(pc.white('  Restore the tests (or strengthen them) and retry. ' +
      'If removing them is intended, escalate:')));
    lines.push(err(pc.white(`  nativ task escalate ${i.taskId} --type architectural_ambiguity --details "..."\n`)));
    return lines;
  }
  lines.push(err(pc.bold(pc.red('  🛑 CIRCUIT BREAKER TRIPPED: Task locked to blocked.'))));
  lines.push(err(pc.magenta(`  Escalation record written to .ai/escalation.json (${i.escalationId})`)));
  if (i.proposal) lines.push(err(pc.magenta(`  Self-healing proposal ${i.proposal.proposalId}: ${i.proposal.command}\n`)));
  return lines;
}

function verifyFailureLines(reason: string, f: VerifyFailure): TextLine[] {
  const lines = [err(pc.red(`\n✖ ${reason}`))];
  if (f.phase) lines.push(err(pc.yellow(`  Phase:   ${f.phase}`)));
  lines.push(err(pc.yellow(`  Command: \`${f.command}\``)));
  if (f.stderr) {
    lines.push(err(pc.red('\n--- stderr ---')));
    lines.push(err(pc.red(f.stderr)));
  }
  if (f.stdout) {
    lines.push(err(pc.dim('\n--- stdout ---')));
    lines.push(err(pc.dim(f.stdout)));
  }
  if (f.staticText) lines.push(err(`\n${f.staticText}`));
  if (f.acceptanceText) lines.push(err(`\n${f.acceptanceText}`));
  if (f.error) lines.push(err(pc.red(`\nError: ${f.error}`)));
  if (f.logFile) lines.push(err(pc.dim(`\n  Full output: ${f.logFile}`)));
  lines.push(err(pc.yellow(`\n⚠ Task remains '${f.status}'. Fix the issue and retry:`)));
  lines.push(err(pc.white(`  nativ task complete ${f.taskId}`)));
  lines.push(err(pc.dim('  (or pass --no-verify to bypass verification check)\n')));
  return lines;
}

type Failed = Exclude<CompleteResult, { ok: true }>;

function timeoutLines(result: Extract<Failed, { code: 'timeout' }>): TextLine[] {
  const lines = [
    err(pc.red(`\n✖ ${result.reason}`)),
    err(pc.yellow('  Not counted as a failed attempt. Raise the limit with --timeout <ms>.\n')),
  ];
  if (!result.blocked) return lines;
  lines.push(...blockLines(result.blocked));
  lines.push(err(pc.red(
    `The gate blocked ${result.taskId} after 2 timeouts in a row. A person raises the limit or fixes the hang.\n`,
  )));
  return lines;
}

function failedChecksLines(result: Extract<Failed, { code: 'verify_failed' }>): TextLine[] {
  const lines = verifyFailureLines(result.reason, result.failure);
  if (!result.blocked) return lines;
  lines.push(...blockLines(result.blocked));
  lines.push(err(pc.red(
    `The gate blocked ${result.failure.taskId} after 3 failed checks. Undo your edits to its target files ` +
      'and report; a person releases it.\n',
  )));
  return lines;
}

function pendingLines(result: Extract<Failed, { code: 'pending' }>): TextLine[] {
  const id = result.jobId;
  return [
    out(pc.yellow(`\n⏳ Check still running as job ${id}. This is not a failure.`)),
    out(`  The check keeps running without this agent. Not counted as an attempt.`),
    out(`  Wait for it: nativ job wait ${id}   Look: nativ job status ${id}`),
    out(`  Calling task complete again on the same task and commit joins this job.\n`),
  ];
}

function completeFailureLines(result: Failed): TextLine[] {
  if (result.code === 'no_plan') {
    return [
      err(pc.red(`\n✖ No .ai/master_plan.json found at: ${result.path}`)),
      out(pc.yellow('Run `nativ init` first to scaffold the workflow.\n')),
    ];
  }
  if (result.code === 'integrity') return integrityLines(result.integrity);
  if (result.code === 'aborted_early') {
    return [
      err(pc.red(`\n✖ ${result.reason}`)),
      err(pc.yellow('  Not counted as a failed attempt. Run `nativ task complete` again.\n')),
    ];
  }
  if (result.code === 'pending') return pendingLines(result);
  if (result.code === 'timeout') return timeoutLines(result);
  if (result.code === 'verify_failed') return failedChecksLines(result);
  if (result.code === 'skip_blocked') {
    return [err(pc.red(`\n✖ ${result.reason}`)), err(pc.yellow(`  Task remains '${result.status}'.\n`))];
  }
  if (result.code === 'changed') return [...infoLines(result.info), err(pc.red(`\n✖ ${result.reason}\n`))];
  return [err(pc.red(`\n✖ ${result.reason}\n`))];
}

export function renderComplete(result: CompleteResult, taskId: string): Rendered {
  if (!result.ok) return { lines: completeFailureLines(result), failed: true };
  const lines = infoLines(result.info);
  const late = result.info.lateNotFound;
  if (late) lines.push(...refusal(late).lines);
  if (result.milestone) lines.push(...milestoneLines(result.milestone));
  if (result.closed.length) lines.push(out(pc.dim(`  Closed its open escalations: ${result.closed.join(', ')}`)));
  lines.push(out(pc.green(`\n✔ Task [${pc.bold(taskId)}] successfully marked as `) + pc.green('✔ completed') + '\n'));
  return { lines, failed: Boolean(late) };
}

export function renderEscalate(result: EscalateResult): Rendered {
  // The plan lock already reported a missing plan.
  if (!result.ok && result.code === 'no_plan') return { lines: [], failed: false };
  if (!result.ok) return refusal(result.reason);
  const next = '  Ask the architect agent (Claude Code, or Antigravity if that is your host) to review ' +
    '.ai/escalation.json, update the affected contracts, and unblock the task. `nativ triage` can assess it first.\n';
  const lines = [
    out(pc.bold(pc.yellow(`\n🚨 Task [${pc.bold(result.taskId)}] Escalated to the Architect!`))),
    out(pc.dim('  Escalation ID:      ') + pc.cyan(result.escalationId)),
    out(pc.dim('  Type:               ') + pc.white(result.type)),
    out(pc.dim('  Reported By:        ') + pc.magenta(`[${result.reportedBy}]`)),
    out(pc.dim('  Affected Contracts: ') + pc.white(result.affected.join(', '))),
    out(pc.dim('  Details:            ') + pc.yellow(result.summary)),
    out(pc.dim('\nNext Step for the Architect:')),
    out(pc.white(next)),
  ];
  return { lines, failed: false };
}

function reclaimTextLines(result: Extract<ReclaimResult, { ok: true }>): TextLine[] {
  const { reclaimed, unknownAge, dryRun, olderThanHours } = result;
  const verb = dryRun ? 'Would reclaim' : 'Reclaimed';
  const lines: TextLine[] = [];
  if (!reclaimed.length) lines.push(out(pc.dim(`\nNo in_progress task has a claim older than ${olderThanHours}h.`)));
  for (const r of reclaimed) {
    const who = r.claimedBy ? ` from ${r.claimedBy}` : '';
    const age = r.ageHours === null ? '' : ` (${r.ageHours}h old)`;
    lines.push(out(pc.yellow(`\n↺ ${verb} [${pc.bold(r.id)}]${who}${age}: back to pending.`)));
  }
  if (reclaimed.length && !dryRun) {
    lines.push(out(pc.dim(
      '  The previous agent may have left partial changes in the working tree; review them before restarting.',
    )));
  }
  if (unknownAge.length) {
    lines.push(out(pc.dim(
      `  No claim time on: ${unknownAge.join(', ')}. Reclaim one by id: nativ task reclaim <taskId>`,
    )));
  }
  lines.push(out(''));
  return lines;
}

export function renderReclaim(result: ReclaimResult, json: boolean): Rendered {
  // The human gate already explained the refusal.
  if (!result.ok && result.code === 'headless') return { lines: [], failed: false };
  if (!result.ok) {
    if (json) return { lines: [out(JSON.stringify({ ok: false, error: result.reason }))], failed: true };
    return refusal(result.reason);
  }
  if (json) return { lines: [out(JSON.stringify(result))], failed: false };
  return { lines: reclaimTextLines(result), failed: false };
}

export function renderAdd(
  result: AddResult,
  json: boolean,
  roleGuide: (agent: SubagentType) => string,
): Rendered {
  if (!result.ok) {
    // The plan lock already reported a missing plan.
    if (result.code === 'no_plan') return { lines: [], failed: false };
    if (json) {
      const body = JSON.stringify({ error: { code: result.code, message: result.message } }, null, 2);
      return { lines: [out(body)], failed: true };
    }
    return refusal(result.message);
  }
  const { retires, fastPath } = result;
  if (json) {
    const body = JSON.stringify(retires ? { ...result.result, retires } : result.result);
    return { lines: [out(body)], failed: false };
  }
  return { lines: addTextLines(result, roleGuide), failed: false };
}

function addTextLines(
  added: Extract<AddResult, { ok: true }>,
  roleGuide: (agent: SubagentType) => string,
): TextLine[] {
  const { task, milestoneId, milestoneName, createdMilestone, reopenedMilestone } = added.result;
  const { retires, fastPath } = added;
  const track = fastPath ? pc.magenta(' [fast path]') : '';
  const files = task.targetFiles.length ? pc.cyan(task.targetFiles.join(', ')) : pc.dim('none');
  const verify = task.verificationCommand
    ? pc.yellow(`\`${task.verificationCommand}\``)
    : pc.dim('none (completion will not be gated)');
  const lines = [out(pc.green(`\n✔ Task [${pc.bold(task.id)}] added to [${milestoneId}] ${milestoneName}`) + track)];
  if (createdMilestone) lines.push(out(pc.cyan(`  Created ${fastPath ? 'fast-path ' : ''}milestone [${milestoneId}]`)));
  if (reopenedMilestone) lines.push(out(pc.yellow(`  Reopened completed milestone [${milestoneId}]`)));
  lines.push(out(pc.dim('  Title:    ') + task.title));
  lines.push(out(pc.dim('  Agent:    ') + pc.magenta(`[${task.assignedSubagent}]`) +
    pc.dim(` -> ${roleGuide(task.assignedSubagent)}`)));
  lines.push(out(pc.dim('  Files:    ') + files));
  lines.push(out(pc.dim('  Verify:   ') + verify));
  if (task.dependencies.length) lines.push(out(pc.dim('  Deps:     ') + task.dependencies.join(', ')));
  if (retires?.proposalId) {
    lines.push(out(pc.yellow(`  Retires:  proposal ${retires.proposalId} for ${retires.paths.join(', ')}. ` +
        retires.note)));
  }
  if (retires?.refusal) lines.push(out(pc.red(`  Retires:  ${retires.refusal} ${retires.note}`)));
  lines.push(out(pc.dim('\n  Start it: ') + pc.white(`nativ task start ${task.id}\n`)));
  return lines;
}
