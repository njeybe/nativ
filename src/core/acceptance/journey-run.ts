import fs from 'node:fs';
import { createRequire as requireFrom } from 'node:module';
import path from 'node:path';
import { loadSettings, loadVerifySettings } from '../../modules/settings/index.js';
import { resolveMainRoot, type AcceptanceCheck } from '../../modules/state/index.js';
import { executeVerification } from '../verifier/executor.js';
import { buildVerifyEnv } from '../verifier/verify-env.js';
import type { VerificationResult } from '../verifier/types.js';
import type { CheckRun } from './evaluate.js';
import { collectArtifacts, type ArtifactRecord } from './journey-artifacts.js';
import { JourneyDriverError, withDriver, type DriverContext } from './journey-driver.js';
import { readJunit, readTap, type ReadCases } from './reports.js';

export const MISSING_TOOL_MESSAGE =
  'Journeys need Playwright in this project. Install it yourself: npm i -D @playwright/test, '
  + 'then npx playwright install chromium.';

const DRIVER_PREFIX = /^Journey driver failed at step \w+: /;
const PROBE_MS = 1000;

export interface JourneyContext {
  /** Folder the journey runs in: the project, or its clean copy. */
  dir: string;
  /** Project root that holds the state and settings. */
  cwd: string;
  configDir: string;
  taskId: string;
  timeout?: number;
  /** Attempt timestamp; artifacts are kept only when it is set. */
  at?: string;
  /** Replaces the Playwright lookup, for tests. */
  detect?: (dir: string) => boolean;
}

export interface JourneyRun {
  run: CheckRun;
  /** The command result; null when the command never ran. */
  res: VerificationResult | null;
  artifacts: ArtifactRecord[];
  /** Files that were dropped or cut, one line each. */
  notes: string[];
  cut?: string;
}

/** Reads the check's JUnit file or TAP output; a string says why it could not be read. */
export function readCheckReport(
  check: AcceptanceCheck, dir: string, stdout: string,
): ReadCases | string {
  const report = check.report;
  if (!report) return [];
  if (report.format === 'tap') return readTap(stdout);
  const file = path.join(dir, report.path ?? '');
  try {
    return readJunit(fs.readFileSync(file, 'utf8'));
  } catch {
    return `the check wrote no report at ${report.path}`;
  }
}

export function hasPlaywright(dir: string): boolean {
  try {
    requireFrom(path.join(dir, 'noop.js')).resolve('@playwright/test', { paths: [dir] });
    return true;
  } catch {
    return false;
  }
}

async function appAnswers(url: string): Promise<boolean> {
  try {
    await fetch(url, { signal: AbortSignal.timeout(PROBE_MS) });
    return true;
  } catch {
    return false;
  }
}

function clearReport(file: string): string | null {
  try {
    fs.rmSync(file, { force: true });
    return null;
  } catch (err) {
    return `could not remove the old report: ${(err as Error).message}`;
  }
}

function failedRun(name: string, error: string, durationMs: number): JourneyRun {
  const run: CheckRun = { name, exitCode: 1, cases: null, durationMs, error };
  return { run, res: null, artifacts: [], notes: [] };
}

function journeyEnv(drive: DriverContext, verifyEnv: string[]): NodeJS.ProcessEnv {
  const vars = buildVerifyEnv(verifyEnv);
  vars.NATIV_JOURNEY_DIR = drive.dir;
  if (drive.url) vars.NATIV_JOURNEY_URL = drive.url;
  if (drive.port !== null) vars.PORT = String(drive.port);
  return vars;
}

async function runInDriver(
  name: string, check: AcceptanceCheck, ctx: JourneyContext, drive: DriverContext,
): Promise<JourneyRun> {
  const { limits } = loadSettings(ctx.configDir).journeys;
  const verifyEnv = loadVerifySettings(resolveMainRoot(ctx.configDir)).verifyEnv;
  const reportPath = check.report?.path;
  const clearError = reportPath ? clearReport(path.join(ctx.dir, reportPath)) : null;
  const options = { env: journeyEnv(drive, verifyEnv) };
  const res = await executeVerification(check.run, ctx.dir, ctx.timeout, options);
  const read = clearError ?? readCheckReport(check, ctx.dir, res.stdout);
  const cases = typeof read === 'string' ? null : read;
  let error = res.cause ? res.error : undefined;
  if (typeof read === 'string' && res.success) error = read;
  if (!res.success && drive.url && !(await appAnswers(drive.url))) {
    error = 'the app stopped during the journey';
  }
  const run: CheckRun = { name, exitCode: res.exitCode, cases, durationMs: res.durationMs };
  if (error) run.error = error;
  const kept = ctx.at
    ? collectArtifacts(ctx.cwd, ctx.taskId, ctx.at, name, drive.dir, limits)
    : { artifacts: [], notes: [] };
  const done: JourneyRun = { run, res, ...kept };
  if (cases?.cut) done.cut = cases.cut;
  return done;
}

/** Runs a journey check in the project's own browser tool; never installs it. */
export async function runJourney(
  name: string, check: AcceptanceCheck, ctx: JourneyContext,
): Promise<JourneyRun> {
  const present = (ctx.detect ?? hasPlaywright)(ctx.dir);
  if (!present) {
    const run: CheckRun = {
      name, exitCode: 0, cases: null, durationMs: 0, missing: MISSING_TOOL_MESSAGE,
    };
    return { run, res: null, artifacts: [], notes: [] };
  }
  const settings = loadSettings(ctx.configDir).journeys;
  const kind = check.journey?.driver ?? 'web';
  const config = {
    kind,
    cwd: ctx.dir,
    verifyEnv: loadVerifySettings(resolveMainRoot(ctx.configDir)).verifyEnv,
    setting: kind === 'cli' ? undefined : settings.drivers[kind],
  };
  const started = Date.now();
  try {
    return await withDriver(config, (drive) => runInDriver(name, check, ctx, drive));
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (!(err instanceof JourneyDriverError)) {
      return failedRun(name, message, Date.now() - started);
    }
    const text = `journey driver step ${err.step} failed: ${message.replace(DRIVER_PREFIX, '')}`;
    return failedRun(name, text, Date.now() - started);
  }
}
