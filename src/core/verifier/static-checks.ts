import type { MasterPlanTask } from '../../modules/state/index.js';
import {
  checkCodeShape, contractDriftGate, formatCodeShapeReport, formatDriftGate, modeForIssue, shippedFinding,
  type RuleFinding, formatRuleFindings, loadRuleEngine, SHIPPED_RULES,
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
  result.error = [result.error, ...errors].filter(Boolean).join('\n');
  return result;
}

async function projectOutcome(dir: string, targets: string[]): Promise<Outcome[]> {
  let engine, rules, entries;
  try {
    engine = await loadRuleEngine();
    rules = engine.loadRules(dir);
    if (!rules.some((r) => r.mode !== 'off')) return [];
    entries = engine.loadBaseline(dir);
  } catch (err) {
    const error = `Project rules could not run: ${(err as Error).message} Only the owner changes this setting.`;
    return [{ findings: [], error }];
  }
  try {
    const { runProjectRules, toFinding } = engine;
    const report = runProjectRules(dir, { rules, entries, targets });
    if (!report) return [];
    const findings = report.open.map(toFinding);
    const blocking = findings.filter((f) => f.mode === 'block');
    const ids = [...new Set(blocking.map((f) => f.rule))].join(', ');
    const count = blocking.length;
    const error = count ? `Project rules failed: ${count} finding${count === 1 ? '' : 's'} set to block (${ids})`
      : undefined;
    return [{ findings, error }, ...report.notes.map((warning) => ({ findings: [], warning }))];
  } catch (err) {
    const message = 'Project rules could not run: ' + (err as Error).message;
    return rules.some((r) => r.mode === 'block')
      ? [{ findings: [], error: message }] : [{ findings: [], warning: message }];
  }
}

export async function applyStaticChecks(
  result: VerificationResult, targetDir: string, task: MasterPlanTask,
): Promise<VerificationResult> {
  if (!result.skipped && !result.success) return result;
  if (canCheck(result)) {
    apply(result, [codeShapeOutcome(result, targetDir, task), driftOutcome(result, targetDir, task)]);
  }
  if (!task.targetFiles?.length) return result;
  apply(result, await projectOutcome(targetDir, task.targetFiles));
  if (result.skipped && !result.success) {
    result.skipped = false;
    if (!task.verificationCommand?.trim() || !result.command) result.command = 'project rules';
  }
  return result;
}

const shipped = new Set<string>(Object.values(SHIPPED_RULES).map((r) => r.id));

/** The formatted findings already include the project-rule summary and ids. */
export function displayError(result: VerificationResult): string | undefined {
  if (!result.ruleFindings?.length) return result.error;
  return result.error?.split('\n').filter((line) => !line.startsWith('Project rules failed: ')).join('\n');
}

export function staticCheckText(result: VerificationResult): string {
  const shape = result.codeShape ? formatCodeShapeReport(result.codeShape) : '';
  const drift = result.contractDrift ? formatDriftGate(result.contractDrift).join('\n') : '';
  const project = result.ruleFindings?.filter((f) => !shipped.has(f.rule)) ?? [];
  return [shape, drift, formatRuleFindings(project)].filter(Boolean).join('\n');
}
