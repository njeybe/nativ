// The refactor gate: a refactor task keeps the tests that passed, its module exports and its baseline.
import { matchesTarget, type MasterPlanTask } from '../../modules/state/index.js';
import {
  createGraph, diskFiles, formatFinding, isEntry, isScript, loadBaseline, loadModuleMap, loadRuleEngine,
  shippedFinding, type ModuleMap, type RuleFiles, type RuleFinding,
} from '../../modules/guards/index.js';
import type { AcceptanceReport } from '../acceptance/run.js';
import { withStartCopy, type StartCopyResult } from '../acceptance/regression.js';
import { lostTests, runTests, type TestRun } from './refactor-tests.js';
import type { VerificationResult } from './types.js';

export interface RefactorOutcome {
  findings: RuleFinding[];
  /** Lines shown on a pass, such as a comparison that was made by exit code. */
  notes: string[];
}

interface ModuleScope {
  name: string;
  declared: string[];
  entry: string[];
}

interface Snapshot {
  run: TestRun;
  /** Each exported name, with the file that exports it. */
  names: Map<string, string>;
}

/** The module the refactor names, when the map has it; null means the task's own files. */
function moduleScope(map: ModuleMap | null, task: MasterPlanTask): ModuleScope | null {
  const name = task.refactor?.module;
  if (!name || !map?.modules[name]) return null;
  const spec = map.modules[name];
  return { name, declared: spec.exports ?? [], entry: spec.entry ?? [] };
}

/** The files whose exports count: the module's entry files, or the task's own files without one. */
function exportFiles(files: RuleFiles, task: MasterPlanTask, scope: ModuleScope | null): string[] {
  const scripts = files.list.filter(isScript);
  if (scope) return scripts.filter((file) => isEntry(scope.entry, file));
  return scripts.filter((file) => (task.targetFiles ?? []).some((p) => matchesTarget(file, p)));
}

function exportedNames(files: RuleFiles, entries: string[]): Map<string, string> {
  const graph = createGraph(files);
  const owners = new Map<string, string>();
  for (const entry of entries) {
    for (const name of graph.exportNames(entry)) {
      if (!owners.has(name)) owners.set(name, entry);
    }
  }
  return owners;
}

/** A removed export is always a finding; an added one passes only when the module map declares it. */
function exportFindings(
  before: Map<string, string>, now: Map<string, string>, scope: ModuleScope | null,
): RuleFinding[] {
  const who = scope ? `module ${scope.name}` : 'the task files';
  const declared = new Set(scope?.declared);
  const removed = [...before]
    .filter(([name]) => !now.has(name))
    .map(([name, file]) => shippedFinding('refactor-exports', 'block', {
      file, message: `${who} no longer exports ${name}`,
    }));
  const added = [...now]
    .filter(([name]) => !before.has(name) && !declared.has(name))
    .map(([name, file]) => shippedFinding('refactor-exports', 'block', {
      file, message: `${who} exports ${name}, which the module map does not declare`,
    }));
  return [...removed, ...added];
}

function exitCodeReason(start: TestRun): string {
  if (!start.result.success) return 'the check fails at the start commit';
  if (!start.cases) return 'the start commit has no readable test list';
  return 'the current code has no readable test list';
}

/** Compares the tests with the start commit's; compares exit codes when either side has no list. */
function behaviourOutcome(file: string, start: TestRun, now: TestRun): RefactorOutcome {
  if (start.result.success && start.cases && now.cases) {
    const findings = lostTests(start.cases, now.cases).map(({ name, state }) => shippedFinding(
      'refactor-behaviour', 'block', { file, message: `test "${name}" passed before and is ${state} now` },
    ));
    return { findings, notes: [] };
  }
  const regressed = start.result.success && !now.result.success;
  const exitFinding = shippedFinding('refactor-behaviour', 'block', {
    file, message: `the check exits with code ${now.result.exitCode} now, but passed at the start commit`,
  });
  return {
    findings: regressed ? [exitFinding] : [],
    notes: [`Behaviour compared by exit code: ${exitCodeReason(start)}.`],
  };
}

/** A criterion whose evidence is not passed, or is stale, blocks the refactor. */
function acceptanceFindings(file: string, task: MasterPlanTask, report?: AcceptanceReport): RuleFinding[] {
  if (!task.acceptanceMap || !report) return [];
  return report.results
    .filter((result) => result.outcome !== 'passed')
    .map((result) => shippedFinding('refactor-behaviour', 'block', {
      file, message: `acceptance criterion ${result.id} is ${result.outcome}`,
    }));
}

/** The rule run on the changed files finds nothing new, and the baseline shrinks where it had entries. */
async function baselineFindings(root: string, workDir: string, task: MasterPlanTask): Promise<RuleFinding[]> {
  const targets = task.targetFiles ?? [];
  if (!targets.length) return [];
  const entries = loadBaseline(root);
  const engine = await loadRuleEngine();
  const report = engine.runProjectRules(workDir, { targets, entries });
  const stale = new Set(report?.stale ?? []);
  const started = Date.parse(task.claimedAt ?? '');
  const isNew = (entry: { at: string }) => Date.parse(entry.at) >= started;
  const scoped = entries.filter((entry) => targets.some((p) => matchesTarget(entry.file, p)));
  const added = scoped.filter((entry) => isNew(entry) && !stale.has(entry));
  const before = scoped.filter((entry) => !isNew(entry));
  const kept = before.filter((entry) => !stale.has(entry));
  const open = (report?.open ?? []).map((hit) => shippedFinding('refactor-baseline', 'block', {
    file: hit.file, line: hit.line, message: `${hit.rule.id} finds a new violation: ${hit.message}`,
  }));
  const grew = added.map((entry) => shippedFinding('refactor-baseline', 'block', {
    file: entry.file, message: `adds a baseline entry for ${entry.rule}: ${entry.what}`,
  }));
  const shrank = before.length > 0 && kept.length >= before.length
    ? [shippedFinding('refactor-baseline', 'block', {
      file: before[0].file,
      message: `removes no baseline entry, though the file had ${before.length} at the start`,
    })]
    : [];
  return [...open, ...grew, ...shrank];
}

async function atStart(
  root: string, workDir: string, task: MasterPlanTask, timeoutMs: number, scope: ModuleScope | null,
): Promise<StartCopyResult<Snapshot>> {
  return withStartCopy({ cwd: workDir, configDir: root, taskId: task.id, files: [] }, async (copy) => {
    const files = diskFiles(copy.dir);
    const run = await runTests(task.verificationCommand ?? '', copy.dir, timeoutMs, copy.env);
    return { run, names: exportedNames(files, exportFiles(files, task, scope)) };
  });
}

async function atCurrent(workDir: string, task: MasterPlanTask, timeoutMs: number, scope: ModuleScope | null) {
  const files = diskFiles(workDir);
  const run = await runTests(task.verificationCommand ?? '', workDir, timeoutMs);
  return { run, names: exportedNames(files, exportFiles(files, task, scope)) };
}

/** Behaviour and exports against the start commit; the file is the refactor's own file. */
async function againstStart(
  file: string, workDir: string, task: MasterPlanTask, timeoutMs: number, scope: ModuleScope | null,
  start: Snapshot,
): Promise<RefactorOutcome> {
  const now = await atCurrent(workDir, task, timeoutMs, scope);
  const behaviour = behaviourOutcome(file, start.run, now.run);
  const exports = exportFindings(start.names, now.names, scope);
  return { findings: [...behaviour.findings, ...exports], notes: behaviour.notes };
}

/** Runs the three refactor checks for a task that has a refactor; the gate turns findings into a failure. */
export async function checkRefactor(
  root: string, workDir: string, task: MasterPlanTask, timeoutMs: number, gate: VerificationResult,
): Promise<RefactorOutcome> {
  if (!task.refactor) return { findings: [], notes: [] };
  const file = task.refactor.file;
  const scope = moduleScope(loadModuleMap(root), task);
  const start = await atStart(root, workDir, task, timeoutMs, scope);
  const compared = start.ok
    ? await againstStart(file, workDir, task, timeoutMs, scope, start.value)
    : { findings: [], notes: [`Behaviour and exports not compared: ${start.reason}.`] };
  const baseline = await baselineFindings(root, workDir, task);
  return {
    findings: [...acceptanceFindings(file, task, gate.acceptance), ...compared.findings, ...baseline],
    notes: compared.notes,
  };
}

/** The text a failed refactor check shows: each finding with its id, place, reason and fix. */
export function refactorFailureText(findings: RuleFinding[]): string {
  return findings.map((finding) => formatFinding(finding).join('\n')).join('\n\n');
}
