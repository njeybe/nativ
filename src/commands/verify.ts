import { resolveState, statePath } from '../modules/state/index.js';
import path from 'node:path';
import pc from 'picocolors';
import type { BatchVerificationResult, VerificationResult } from '../core/verifier.js';
import { verifyTasks, compactBatch } from '../modules/app/index.js';
import { loadPlan } from '../core/lock-manager.js';
import { evaluateSkip } from '../core/verifier/skip-policy.js';
import { resolveActiveProfileSettings } from '../core/profiles.js';
import { digestFailure } from '../core/verifier/output-digest.js';
import { displayError, parseIsolation, resultAcceptanceText, staticCheckText } from '../modules/gate/index.js';

export { parseIsolation };

export interface VerifyOptions {
  all?: boolean;
  milestone?: string;
  json?: boolean;
  timeout?: number;
  isolation?: string;
  clean?: boolean;
  seed?: number;
}

function printAcceptance(result: Parameters<typeof resultAcceptanceText>[0], taskId: string): void {
  const text = resultAcceptanceText(result, taskId);
  if (text) console.error(text);
}

function printStatic(result: VerificationResult): void {
  const text = staticCheckText(result);
  if (text) console.error(text);
}

export async function runVerify(
  taskId?: string,
  targetDirArg?: string,
  options: VerifyOptions = {}
): Promise<BatchVerificationResult> {
  const targetDir = path.resolve(targetDirArg || process.cwd());
  const batch = await verifyTasks({ root: targetDir, taskId, ...options });

  if (options.json) {
    console.log(JSON.stringify(compactBatch(batch, targetDir)));
    if (batch.failed > 0) {
      process.exitCode = 1;
    }
    return batch;
  }

  console.log(pc.bold(pc.cyan(`\nVerification Gatekeeper: ${batch.projectName}`)));
  console.log(pc.dim(`Workspace: ${targetDir}\n`));

  if (batch.total === 0) {
    console.log(pc.yellow('No candidate tasks found to verify. Specify a taskId, --milestone, or --all.\n'));
    return batch;
  }

  const skipMode = resolveActiveProfileSettings(targetDir).skippedCheck;
  const plan = loadPlan(statePath(resolveState(targetDir), 'plan'), { silent: true });
  const planTasks = plan?.milestones.flatMap((m) => m.tasks) ?? [];
  for (const t of batch.tasks) {
    const elapsed = (t.result.durationMs / 1000).toFixed(2);

    if (t.result.skipped && (t.result as { skipReason?: string }).skipReason === 'dropped') {
      console.log(pc.dim(`  ○ [${t.taskId}] ${t.title} — dropped (skipped)`));
      continue;
    }

    if (t.result.skipped) {
      console.log(pc.dim(`  ○ [${t.taskId}] ${t.title} — no verification command (skipped)`));
      printStatic(t.result);
      for (const w of t.result.warnings ?? []) console.log(pc.yellow(`    ⚠ ${w}`));
      const pt = planTasks.find((x) => x.id === t.taskId);
      const skip = pt && evaluateSkip(pt, skipMode);
      if (skip?.message) console.log(pc.yellow(`    ⚠ ${skip.message}`));
      continue;
    }

    if (t.result.success) {
      console.log(
        pc.green(`  ✔ [${pc.bold(t.taskId)}] ${t.title}`) +
          pc.dim(` (${elapsed}s, isolation: ${t.result.isolation ?? 'none'})`) +
          pc.yellow(` \`${t.result.command}\``)
      );
      printStatic(t.result);
      for (const w of t.result.warnings ?? []) console.log(pc.yellow(`    ⚠ ${w}`));
      printAcceptance(t.result, t.taskId);
      if (t.result.phases?.length) {
        console.log(pc.dim(`    Phases passed: ${t.result.phases.map((p) => p.name).join(', ')}`));
      }
    } else {
      console.log(
        pc.red(`  ✖ [${pc.bold(t.taskId)}] ${t.title}`) +
          pc.dim(` (${elapsed}s, exit ${t.result.exitCode}, isolation: ${t.result.isolation ?? 'none'})`) +
          pc.yellow(` \`${t.result.command}\``)
      );
      printStatic(t.result);
      for (const w of t.result.warnings ?? []) console.log(pc.yellow(`    ⚠ ${w}`));
      printAcceptance(t.result, t.taskId);
      const failedPhase = t.result.phases?.find((p) => !p.success);
      if (failedPhase) console.log(pc.red(`    Failed in phase "${failedPhase.name}"`));

      const digest = digestFailure(targetDir, t.taskId, t.result);
      if (digest.stderr) {
        console.log(pc.red(`\n--- [${t.taskId}] stderr ---`));
        console.log(pc.red(digest.stderr));
      }
      if (digest.stdout) {
        console.log(pc.dim(`\n--- [${t.taskId}] stdout ---`));
        console.log(pc.dim(digest.stdout));
      }
      const error = displayError(t.result);
      if (error && !t.result.stderr?.includes(error)) {
        console.log(pc.red(`\nError: ${error}`));
      }
      if (digest.logFile) console.log(pc.dim(`  Full output: ${digest.logFile}`));
      console.log('');
    }
  }

  const totalTime = (batch.durationMs / 1000).toFixed(2);
  console.log(pc.dim('\n────────────────────────────────────────────────────────────────'));

  const summary = `Tasks: ${batch.total} | Passed: ${batch.passed} | Failed: ${batch.failed} | Skipped: ${batch.skipped} (${totalTime}s)`;

  if (batch.failed > 0) {
    console.log(pc.bold(pc.red(`✖ Verification FAILED: ${summary}\n`)));
    process.exitCode = 1;
  } else {
    console.log(pc.bold(pc.green(`✔ Verification PASSED: ${summary}\n`)));
  }

  return batch;
}
