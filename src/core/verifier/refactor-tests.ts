// Runs a refactor check's command and reads the test cases it printed, as TAP or JUnit on stdout.
import { readJunit, readTap, type TestCase } from '../acceptance/reports.js';
import { executeVerification } from './executor.js';
import type { VerificationResult } from './types.js';

const TAP_LINE = /^\s*(?:not )?ok\b/m;
const JUNIT_CASE = /<testcase\b/;

export interface TestRun {
  result: VerificationResult;
  /** Null when the output holds no readable test list. */
  cases: TestCase[] | null;
}

/** The cases a run printed, or null when it printed none that can be read. */
export function readTestCases(output: string): TestCase[] | null {
  let cases: TestCase[] = [];
  if (TAP_LINE.test(output)) cases = readTap(output);
  else if (JUNIT_CASE.test(output)) cases = readJunit(output);
  return cases.length ? cases : null;
}

export async function runTests(
  command: string, cwd: string, timeoutMs: number, env?: NodeJS.ProcessEnv,
): Promise<TestRun> {
  const result = await executeVerification(command, cwd, timeoutMs, env ? { env } : {});
  return { result, cases: readTestCases(result.stdout ?? '') };
}

export type LostState = 'missing' | 'failing' | 'skipped';

/** Tests that passed in `before` and are missing, failing or skipped in `after`. */
export function lostTests(before: TestCase[], after: TestCase[]): { name: string; state: LostState }[] {
  const passedBefore = [...new Set(before.filter((c) => c.status === 'passed').map((c) => c.name))];
  return passedBefore.flatMap((name): { name: string; state: LostState }[] => {
    const now = after.filter((c) => c.name === name);
    if (!now.length) return [{ name, state: 'missing' }];
    if (now.some((c) => c.status === 'passed')) return [];
    const state: LostState = now[0].status === 'failed' ? 'failing' : 'skipped';
    return [{ name, state }];
  });
}
