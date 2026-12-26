import pc from 'picocolors';
import { proposePatch } from '../../modules/contracts/index.js';
import {
  escalateTask, escalationRequest, readExplainArg, recordExplanation, renderEscalate,
} from '../../modules/app/index.js';
import { getPlanPath, ProposePatchOptions } from './task-common.js';
import { printRendered } from './task-lifecycle.js';

export async function runTaskEscalate(
  taskId: string,
  targetDirArg?: string,
  options: {
    type?: string;
    details?: string;
    affected?: string;
    explain?: string;
  } = {}
) {
  const explain = readExplainArg(options.explain);
  if (explain.error) {
    console.error(pc.red(`✖ ${explain.error}`));
    process.exitCode = 1;
    return;
  }
  const { targetDir } = getPlanPath(targetDirArg);
  const input = { taskId, root: targetDir, type: options.type, details: options.details, affected: options.affected };
  const result = await escalateTask(input, { contractsBase: process.cwd() });
  printRendered(renderEscalate(result));
  if (!result.ok) return;
  const note = recordExplanation(targetDir, escalationRequest(result), explain.explanation);
  if (note) console.error(pc.yellow(note));
}

export async function runTaskProposePatch(targetDirArg: string | undefined, options: ProposePatchOptions) {
  const verdict = proposePatch(targetDirArg, options);

  if (options.json) {
    console.log(JSON.stringify(verdict, null, 2));
    if (!verdict.approved) {
      process.exitCode = 1;
    }
    return verdict;
  }

  if (verdict.approved) {
    console.log(pc.green(`\n✔ [GOVERNOR APPROVED] Blast Radius: `) + pc.cyan(verdict.blastRadius));
    console.log(pc.dim('  Rule:    ') + pc.yellow(verdict.ruleId));
    console.log(pc.dim('  Message: ') + verdict.message);
    if (verdict.patchApplied) {
      console.log(pc.green(`  Patch automatically merged into .ai/${options.target === 'db_schema' ? 'db_schema.json' : 'api_contracts.json'}`));
      console.log(pc.dim(`  Audit log updated at .ai/audit_log.jsonl\n`));
    }
  } else {
    console.error(pc.red(`\n✖ [GOVERNOR REJECTED] Blast Radius: `) + pc.red(verdict.blastRadius));
    console.error(pc.yellow(`  Rule:    ${verdict.ruleId}`));
    console.error(pc.red(`  Message: ${verdict.message}`));
    if (verdict.violations.length > 0) {
      console.error(pc.dim('  Violations:'));
      verdict.violations.forEach((v) => console.error(pc.red(`    • ${v}`)));
    }
    console.error(pc.yellow(`  Circuit Breaker: ${verdict.circuitBreaker.consecutiveFailures}/${verdict.circuitBreaker.maxThreshold} failures`));
    if (verdict.circuitBreaker.tripped) {
      console.error(pc.bold(pc.red(`  🛑 CIRCUIT BREAKER TRIPPED: Task locked to blocked.`)));
      console.error(pc.magenta(`  Escalation record written to .ai/escalation.json (${verdict.diagnosticBundle?.escalationId})\n`));
    } else {
      console.error(pc.dim('  Fix the issue or formulate a backward-compatible proposal.\n'));
    }
    process.exitCode = 1;
  }
  return verdict;
}
