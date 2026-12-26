import { randomInt } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { redactSecrets, type AcceptanceCheck, type MasterPlanTask } from '../../modules/state/index.js';
import { planStore } from '../../modules/plan/index.js';
import { loadSettings } from '../../modules/settings/index.js';
import { executeVerification } from '../verifier/executor.js';
import { openIsolation, type IsolationPlan } from '../verifier/isolation.js';
import { saveFullLog } from '../verifier/output-digest.js';
import { evaluate, type CheckRun, type CriterionResult, type RegressionRun } from './evaluate.js';
import { policyFor } from './policy.js';
import { withStartCopy } from './regression.js';
import { criterionFingerprint } from './fingerprint.js';
import {
  evidenceOf, planProperty, propertyRunOf, withPropertyRuns, type PropertyPlan,
} from './property-run.js';
import type { CheckSummary } from './proof-store.js';
import type { ArtifactRecord } from './journey-artifacts.js';
import { readCheckReport, runJourney } from './journey-run.js';
import type { TestCase } from './reports.js';

type RunTask = Pick<
  MasterPlanTask, 'id' | 'acceptanceCriteria' | 'acceptanceMap' | 'targetFiles' | 'changeKind'
>;

export interface AcceptanceOptions {
  cwd: string;
  configDir: string;
  timeout?: number;
  isolation?: 'none' | 'clean';
  seed?: number;
  /** Replaces the Playwright lookup of journey checks, for tests. */
  detectTool?: (dir: string) => boolean;
  /** Attempt time for journey artifacts; set by runAcceptance. */
  at?: string;
}

export interface AcceptanceReport {
  mode: 'warn' | 'block';
  results: CriterionResult[];
  checks: CheckSummary[];
  /** Attempt time; names the folder that holds the journey artifacts. */
  at: string;
  /** Fingerprint of each criterion, taken from the code that was run. */
  fingerprints: Record<string, string>;
  /** Names of the policy rules that covered the task; absent when none did. */
  policy?: string[];
  /** Review criteria are left out: they never block a worker. */
  counts: { required: number; verified: number };
}

const SUMMARY_MAX = 300;

function usedChecks(task: RunTask): string[] {
  const names = new Set<string>();
  for (const req of Object.values(task.acceptanceMap?.criteria ?? {})) {
    for (const entry of req.evidence ?? []) names.add(entry.check);
  }
  return [...names].sort();
}

function clearReport(file: string): string | null {
  try {
    fs.rmSync(file, { force: true });
    return null;
  } catch (err) {
    return `could not remove the old report: ${(err as Error).message}`;
  }
}

function envFor(
  plan: IsolationPlan, seed: number | undefined, property: PropertyPlan | undefined,
): NodeJS.ProcessEnv | undefined {
  if (seed === undefined) return plan.env;
  const base = plan.env ?? { ...process.env, NATIV_VERIFY_SANDBOX: '1' };
  return withPropertyRuns({ ...base, NATIV_TEST_SEED: String(seed) }, property);
}

interface Ran {
  run: CheckRun;
  summary: CheckSummary;
}

interface Place {
  dir: string;
  env: NodeJS.ProcessEnv | undefined;
  /** Names the log file and the summary; differs from the check name off the current code. */
  label: string;
  /** Attempt time; journey artifacts are kept only for the current code. */
  at?: string;
  /** Set for a property check: its seed and run count. */
  property?: PropertyPlan;
}

async function runJourneyIn(
  task: RunTask, name: string, check: AcceptanceCheck, place: Place, o: AcceptanceOptions,
): Promise<Ran> {
  const ctx = {
    dir: place.dir, cwd: o.cwd, configDir: o.configDir, taskId: task.id, timeout: o.timeout,
    at: place.at, detect: o.detectTool,
  };
  const done = await runJourney(name, check, ctx);
  const logTask = `${task.id}-acceptance-${place.label}`.replace(/[^\w.-]/g, '_');
  const failed = done.res !== null && !(done.res.success && !done.run.error);
  const logFile = failed && done.res ? saveFullLog(o.cwd, logTask, done.res) : null;
  const cut = [done.cut, ...done.notes].filter(Boolean).join('; ') || undefined;
  const summary = summarize(done.run, done.res?.stderr ?? '', cut, logFile);
  summary.name = place.label;
  if (done.artifacts.length > 0) summary.artifacts = done.artifacts;
  return { run: done.run, summary };
}

async function runIn(
  task: RunTask, name: string, check: AcceptanceCheck, place: Place, o: AcceptanceOptions,
  seed: number | undefined,
): Promise<Ran> {
  if (check.kind === 'journey') return runJourneyIn(task, name, check, place, o);
  const { dir } = place;
  const reportPath = check.report?.path;
  const clearError = reportPath ? clearReport(path.join(dir, reportPath)) : null;
  const res = await executeVerification(check.run, dir, o.timeout, { env: place.env });
  const read = clearError ?? readCheckReport(check, dir, res.stdout);
  const cases = typeof read === 'string' ? null : read;
  const readError = typeof read === 'string' && res.success ? read : undefined;
  const error = res.cause ? res.error : readError;
  const run: CheckRun = { name, exitCode: res.exitCode, cases, durationMs: res.durationMs };
  if (error) run.error = error;
  if (seed !== undefined) run.seed = seed;
  if (place.property) run.property = propertyRunOf(place.property, check, res, dir, res.success && !error);
  const logTask = `${task.id}-acceptance-${place.label}`.replace(/[^\w.-]/g, '_');
  const logFile = res.success && !error ? null : saveFullLog(o.cwd, logTask, res);
  const summary = summarize(run, res.stderr, cases?.cut, logFile);
  summary.name = place.label;
  return { run, summary };
}

function runCheck(
  task: RunTask, name: string, check: AcceptanceCheck, plan: IsolationPlan, o: AcceptanceOptions,
  minRuns: number,
): Promise<Ran> {
  const seed = (check.seed || check.kind === 'property') ? (o.seed ?? randomInt(1, 2 ** 31)) : undefined;
  const property = planProperty(check, seed, minRuns);
  const place = { dir: plan.dir ?? o.cwd, env: envFor(plan, seed, property), label: name, at: o.at, property };
  return runIn(task, name, check, place, o, seed);
}

function regressionChecks(task: RunTask): string[] {
  const names = new Set<string>();
  for (const req of Object.values(task.acceptanceMap?.criteria ?? {})) {
    for (const entry of req.evidence ?? []) {
      if (entry.regression) names.add(entry.check);
    }
  }
  return [...names].sort();
}

async function runRegression(
  task: RunTask, name: string, check: AcceptanceCheck, current: Ran | undefined, o: AcceptanceOptions,
  minRuns: number,
): Promise<{ reg: RegressionRun; ran?: Ran }> {
  const seed = current?.run.seed;
  const copy = { cwd: o.cwd, configDir: o.configDir, taskId: task.id, files: check.files ?? [], seed };
  const label = `${name} (start commit)`;
  const property = planProperty(check, seed, minRuns);
  const done = await withStartCopy(copy, ({ dir, env }) => {
    const place = { dir, env: withPropertyRuns(env, property), label, property };
    return runIn(task, name, check, place, o, seed);
  });
  if (!done.ok) return { reg: { name, run: null, missing: done.missing, reason: done.reason } };
  return { reg: { name, run: done.value.run }, ran: done.value };
}

function count(cases: TestCase[] | null, status: TestCase['status']): number {
  return (cases ?? []).filter((c) => c.status === status).length;
}

function summarize(run: CheckRun, stderr: string, cut: string | undefined, logFile: string | null): CheckSummary {
  const passed = count(run.cases, 'passed');
  const failed = count(run.cases, 'failed');
  const skipped = count(run.cases, 'skipped');
  const parts = [`${passed} passed`];
  if (run.property) parts.push(`${run.property.runs} runs, seed ${run.property.seed}`);
  if (failed) parts.push(`${failed} failed`);
  if (skipped) parts.push(`${skipped} skipped`);
  const why = run.error ?? (run.exitCode !== 0 ? `exit code ${run.exitCode}` : undefined);
  const text = [parts.join(', '), why, cut].filter(Boolean).join('; ');
  const tail = run.cases === null && !why ? stderr.trim().split('\n').pop() : undefined;
  const summary: CheckSummary = {
    name: run.name, exitCode: run.exitCode, durationMs: run.durationMs, passed, failed, skipped,
    summary: redactSecrets([text, tail].filter(Boolean).join('; ')).slice(0, SUMMARY_MAX),
  };
  if (run.seed !== undefined) summary.seed = run.seed;
  if (run.property) summary.property = evidenceOf(run.property);
  if (logFile) summary.logFile = logFile;
  return summary;
}

function countsOf(results: CriterionResult[]): AcceptanceReport['counts'] {
  const required = results.filter((r) => r.outcome !== 'review');
  return { required: required.length, verified: required.filter((r) => r.outcome === 'passed').length };
}

/** Runs each check the map uses once and judges every criterion; null when nothing is to run. */
export async function runAcceptance(
  task: RunTask, options: AcceptanceOptions,
): Promise<AcceptanceReport | null> {
  const map = task.acceptanceMap;
  if (!map) return null;
  const settings = loadSettings(options.configDir).acceptance;
  if (settings.mode === 'off') return null;
  const policy = policyFor(task, settings.policy);
  const mode = policy.mode === 'block' ? 'block' : settings.mode;
  const at = new Date().toISOString();
  const plan = await openIsolation(options.cwd, options.configDir, options.isolation ?? 'none');
  const minRuns = settings.propertyMinRuns;
  const ran: Ran[] = [];
  try {
    for (const name of usedChecks(task)) {
      const check = map.checks[name];
      if (check) ran.push(await runCheck(task, name, check, plan, { ...options, at }, minRuns));
    }
  } finally {
    await plan.dispose?.();
  }
  const regressions: RegressionRun[] = [];
  const old: Ran[] = [];
  for (const name of regressionChecks(task)) {
    const check = map.checks[name];
    if (!check) continue;
    const current = ran.find((r) => r.run.name === name);
    const done = await runRegression(task, name, check, current, options, minRuns);
    regressions.push(done.reg);
    if (done.ran) old.push(done.ran);
  }
  const results = evaluate(task, ran.map((r) => r.run), [], regressions, policy);
  const features = planStore.readPlan(options.cwd)?.featureMap;
  const fingerprints: Record<string, string> = {};
  for (const { id } of results) {
    fingerprints[id] = criterionFingerprint(options.cwd, task, id, features);
  }
  const report: AcceptanceReport = {
    mode, results, at, checks: [...ran, ...old].map((r) => r.summary), fingerprints, counts: countsOf(results),
  };
  if (policy.rules.length > 0) report.policy = policy.rules;
  return report;
}
