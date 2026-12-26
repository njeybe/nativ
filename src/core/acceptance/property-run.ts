import fs from 'node:fs';
import path from 'node:path';
import type { AcceptanceCheck } from '../../modules/state/index.js';
import type { VerificationResult } from '../verifier/types.js';
import { readPropertyFailure, type PropertyFailure } from './property-output.js';

/** What a property check is asked to do: one seed and one run count for the whole attempt. */
export interface PropertyPlan {
  seed: number;
  /** Generated inputs to ask for. */
  runs: number;
  /** The project minimum from settings. */
  minRuns: number;
}

export interface PropertyRun extends PropertyPlan {
  tool?: string;
  /** Set only when the check did not pass and its output shows a property failure. */
  failure?: PropertyFailure;
}

/** The part of a property run the proof keeps; the minimum is a project setting, not a run fact. */
export type PropertyEvidence = Omit<PropertyRun, 'minRuns'>;

const RULE_ID = 'NATIV-PROP-001';
const TRAILING_STOPS = /\.{2,}$/;

export function planProperty(
  check: AcceptanceCheck, seed: number | undefined, minRuns: number,
): PropertyPlan | undefined {
  if (check.kind !== 'property' || seed === undefined) return undefined;
  return { seed, runs: check.property?.runs ?? minRuns, minRuns };
}

export function withPropertyRuns(env: NodeJS.ProcessEnv, plan: PropertyPlan | undefined): NodeJS.ProcessEnv {
  if (!plan) return env;
  return { ...env, NATIV_PROPERTY_RUNS: String(plan.runs) };
}

/** Text of a JUnit report file; TAP is read from stdout, so it adds nothing here. */
function reportText(check: AcceptanceCheck, dir: string): string {
  const report = check.report;
  if (report?.format !== 'junit' || !report.path) return '';
  const file = path.join(dir, report.path);
  return fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
}

export function propertyRunOf(
  plan: PropertyPlan, check: AcceptanceCheck, res: VerificationResult, dir: string, passed: boolean,
): PropertyRun {
  const run: PropertyRun = { ...plan };
  if (check.property?.tool) run.tool = check.property.tool;
  if (passed) return run;
  const failure = readPropertyFailure([res.stdout, res.stderr, reportText(check, dir)].join('\n'));
  if (failure) run.failure = failure;
  return run;
}

export function evidenceOf(run: PropertyRun): PropertyEvidence {
  const { minRuns, ...evidence } = run;
  return evidence;
}

function singleFinalStop(text: string): string {
  return text.replace(TRAILING_STOPS, '.');
}

/** Reason for a failed property check: the rule id, the smallest input and the rerun command. */
export function failedPropertyReason(judged: string, run: PropertyRun, check: AcceptanceCheck): string {
  const rerun = `Rerun: NATIV_TEST_SEED=${run.seed} NATIV_PROPERTY_RUNS=${run.runs} ${check.run}`;
  const failure = run.failure;
  if (!failure) return singleFinalStop(`${judged} ${rerun}`);
  const count = failure.failedAfter === undefined ? '' : ` after ${failure.failedAfter} of ${run.runs} runs`;
  const head = `Property failed${count} (seed ${run.seed}).`;
  return singleFinalStop(`${RULE_ID} ${head} Smallest failing input: ${failure.counterexample}. ${rerun}`);
}

export function tooFewRuns(run: PropertyRun): boolean {
  return run.runs < run.minRuns;
}

export function fewRunsReason(name: string, run: PropertyRun): string {
  return `Check ${name} ran ${run.runs} generated inputs; this project needs at least ${run.minRuns}.`;
}

export function fewRunsNext(name: string, run: PropertyRun): string {
  return `Set property.runs of check ${name} to ${run.minRuns} or more, then run it again.`;
}
