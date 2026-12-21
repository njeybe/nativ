import type { MasterPlanTask } from '../../modules/state/index.js';
import {
  checkCodeShape, contractDriftGate, formatCodeShapeReport, formatDriftGate, modeForIssue, shippedFinding,
  type RuleFinding,
} from '../../modules/guards/index.js';
import type { VerificationResult } from './types.js';

/** What one static check found: findings, the error that fails the result, a note when it could not run. */
interface Outcome {
  findings: RuleFinding[];
  error?: string;
  warning?: string;
}

const NOTHING: Outcome = { findings: [] };

/** Both checks run only on a command that ran and passed. */
const canCheck = (result: VerificationResult) => !result.skipped && result.success;

function codeShapeOutcome(result: VerificationResult, dir: string, task: MasterPlanTask): Outcome {
  const report = checkCodeShape(dir, task.targetFiles || []);
  if (report.issues.length === 0) return NOTHING;
  result.codeShape = report;
  const findings: RuleFinding[] = [];
  for (const issue of report.issues) {
    const mode = modeForIssue(report, issue);
    if (mode === 'off') continue;
    const { file, line, message } = issue;
    findings.push(shippedFinding(issue.kind, mode, { file, line, message }));
  }
  const blocking = report.issues.filter((i) => modeForIssue(report, i) === 'block');
  if (blocking.length === 0) return { findings };
  const names = [...new Set(blocking.filter((i) => i.category === 'config')
    .map((i) => i.message.split(' ')[0]))];
  const config = names.length > 0 ? `; unset-variable fallbacks: ${names.join(', ')}` : '';
  return { findings, error: `Code shape check failed: ${blocking.length} issue(s) set to block${config}` };
}

function driftOutcome(result: VerificationResult, dir: string, task: MasterPlanTask): Outcome {
  const scope = task.targetFiles || [];
  if (scope.length === 0) return NOTHING;
  let gate;
  try {
    gate = contractDriftGate(dir, { scope });
  } catch (err: any) {
    return { findings: [], warning: `Contract drift check could not run: ${err?.message ?? err}` };
  }
  if (!gate || (!gate.blocking.length && !gate.warnings.length)) return NOTHING;
  result.contractDrift = { blocking: gate.blocking, warnings: gate.warnings };
  const toFinding = (mode: 'warn' | 'block') => (i: (typeof gate.blocking)[number]) =>
    shippedFinding(i.kind, mode, { file: i.file, line: i.line, message: i.message });
  const findings = [...gate.blocking.map(toFinding('block')), ...gate.warnings.map(toFinding('warn'))];
  if (gate.blocking.length === 0) return { findings };
  const error = `Contract drift check failed: ${gate.blocking.length} issue(s) set to block. `
    + 'Update the code, or propose a contract change with nativ task propose-patch.';
  return { findings, error };
}

/** Puts every outcome on the result and fails it once with all the errors. */
function apply(result: VerificationResult, outcomes: Outcome[]): VerificationResult {
  const findings = outcomes.flatMap((o) => o.findings);
  const blocking = findings.filter((f) => f.mode === 'block');
  const warnings = findings.filter((f) => f.mode === 'warn');
  const all = [...blocking, ...warnings];
  if (all.length > 0) result.ruleFindings = [...(result.ruleFindings ?? []), ...all];
  const notes = outcomes.flatMap((o) => (o.warning ? [o.warning] : []));
  if (notes.length > 0) result.warnings = [...(result.warnings ?? []), ...notes];
  const errors = outcomes.flatMap((o) => (o.error ? [o.error] : []));
  if (errors.length === 0) return result;
  result.success = false;
  result.exitCode = 1;
  result.error = errors.join('\n');
  return result;
}

/** Both checks run even when the first blocks, so a worker sees every error in one go. */
export function applyStaticChecks(
  result: VerificationResult, targetDir: string, task: MasterPlanTask,
): VerificationResult {
  if (!canCheck(result)) return result;
  const shape = codeShapeOutcome(result, targetDir, task);
  const drift = driftOutcome(result, targetDir, task);
  return apply(result, [shape, drift]);
}

/** The code-shape text, then the drift text; empty when there is nothing to show. */
export function staticCheckText(result: VerificationResult): string {
  const shape = result.codeShape ? formatCodeShapeReport(result.codeShape) : '';
  const drift = result.contractDrift ? formatDriftGate(result.contractDrift).join('\n') : '';
  return [shape, drift].filter(Boolean).join('\n');
}
