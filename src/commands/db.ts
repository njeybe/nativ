import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, type SpawnOptions } from 'node:child_process';
import pc from 'picocolors';
import {
  diffReport, diffSchemas, inspectReport, introspectEnv, keyFamily, loadContractTables,
  resolveConnections,
} from '../modules/db/index.js';
import type { DatabaseEnv } from '../modules/db/index.js';
import { resolveState, statePath } from '../modules/state/index.js';
import {
  DEFAULT_STUDIO_PORT, startStudioServer, writeContractSchema, type StudioServerHandle,
} from '../server/studio-server.js';
import { renderStudioHtml } from '../server/studio-ui.js';
import { isInteractive, refuseHeadless } from '../core/human-gate.js';
import { createStudioSession, type HumanSession } from '../server/studio-session.js';
import { printStatusLine, printDiff, printInspectTables } from './db/db-formatter.js';

function resolveDir(targetDirArg?: string): string {
  return path.resolve(targetDirArg || process.cwd());
}

function packageVersion(): string {
  try {
    const pkg = JSON.parse(fs.readFileSync(new URL('../../package.json', import.meta.url), 'utf8')) as { version?: string };
    return pkg.version ?? '1.0.0';
  } catch {
    return '1.0.0';
  }
}

function parseEnvOption(value: string | undefined, fallback: DatabaseEnv): DatabaseEnv | null {
  if (!value) return fallback;
  const v = value.toLowerCase();
  if (v === 'dev' || v === 'prod') return v;
  console.error(pc.red(`\n✖ Invalid environment "${value}". Use 'dev' or 'prod'.\n`));
  process.exitCode = 1;
  return null;
}

export async function runDbStatus(targetDirArg?: string, options: { json?: boolean } = {}): Promise<void> {
  const targetDir = resolveDir(targetDirArg);
  const [dev, prod] = await Promise.all([introspectEnv(targetDir, 'dev'), introspectEnv(targetDir, 'prod')]);

  if (options.json) {
    console.log(JSON.stringify({ dev: dev.status, prod: prod.status }, null, 2));
    return;
  }

  console.log(pc.bold(pc.cyan('\nnativ Database Telemetry')));
  printStatusLine('dev', dev.status);
  printStatusLine('prod', prod.status);
  console.log('');
  if (!dev.status.connected && !prod.status.connected) process.exitCode = 1;
}

export async function runDbInspect(
  targetDirArg?: string,
  options: { env?: string; table?: string; json?: boolean } = {},
): Promise<void> {
  const env = parseEnvOption(options.env, 'dev');
  if (!env) return;
  const targetDir = resolveDir(targetDirArg);
  const report = await inspectReport(targetDir, env, options.table);

  if (report.kind === 'unavailable') {
    if (options.json) console.log(JSON.stringify({ status: report.result.status, tables: [] }, null, 2));
    else console.error(pc.red(`\n✖ ${env.toUpperCase()} database unavailable: ${report.result.status.error}\n`));
    process.exitCode = 1;
    return;
  }
  if (report.kind === 'missing') {
    console.error(pc.red(`\n✖ ${report.word} "${options.table}" not found in ${env.toUpperCase()}.\n`));
    process.exitCode = 1;
    return;
  }
  const { result, tables, collection } = report;
  if (options.json) {
    console.log(JSON.stringify({ status: result.status, tables }, null, 2));
    return;
  }
  printInspectTables(env, result.status.maskedUrl, tables, collection ? 'Collections' : 'Tables', collection);
}

export async function runDbDiff(
  targetDirArg?: string,
  options: { target?: string; json?: boolean; exitCode?: boolean } = {},
): Promise<void> {
  const target = (options.target ?? 'prod').toLowerCase();
  if (target !== 'prod' && target !== 'contract') {
    console.error(pc.red(`\n✖ Invalid --target "${options.target}". Use 'prod' or 'contract'.\n`));
    process.exitCode = 1;
    return;
  }
  const report = await diffReport(resolveDir(targetDirArg), target);
  if (report.kind === 'unavailable') {
    printDiffUnavailable(report.env, report.error);
    process.exitCode = 1;
    return;
  }
  if (options.json) console.log(JSON.stringify(report.diff, null, 2));
  else printDiff(report.diff, target === 'contract' ? contractLabel(resolveDir(targetDirArg)) : 'Prod');

  const s = report.diff.summary;
  if (options.exitCode && s.addedTablesCount + s.alteredTablesCount + s.droppedTablesCount > 0) process.exitCode = 1;
}

// Project-relative display name of the contract schema file.
function contractLabel(targetDir: string): string {
  const file = statePath(resolveState(targetDir), 'dbSchema');
  return path.relative(targetDir, file).split(path.sep).join('/');
}

function printDiffUnavailable(env: 'dev' | 'prod', error?: string | null): void {
  if (env === 'dev') {
    console.error(pc.red(`\n✖ Dev database unavailable: ${error}\n`));
    return;
  }
  console.error(pc.red(`\n✖ Prod database unavailable: ${error}`));
  console.log(pc.yellow('  Tip: use --target contract to compare Dev against .ai/db_schema.json instead.\n'));
}

/** Exports a live schema into .ai/db_schema.json. Previews unless --yes is passed. */
export async function runDbSync(targetDirArg?: string, options: { source?: string; yes?: boolean } = {}): Promise<void> {
  const source = parseEnvOption(options.source, 'dev');
  if (!source) return;
  const targetDir = resolveDir(targetDirArg);

  const result = await introspectEnv(targetDir, source);
  if (!result.status.connected) {
    console.error(pc.red(`\n✖ ${source.toUpperCase()} database unavailable: ${result.status.error}\n`));
    process.exitCode = 1;
    return;
  }

  const diff = diffSchemas(result.tables, loadContractTables(targetDir));
  const s = diff.summary;
  const changed = s.addedTablesCount + s.alteredTablesCount + s.droppedTablesCount;

  console.log(pc.bold(pc.cyan(`\nSync ${source.toUpperCase()} schema → .ai/db_schema.json`)) + pc.dim(` · ${result.status.maskedUrl}`));
  if (!changed) {
    console.log(pc.green('✔ Contract already matches the live schema. Nothing to write.\n'));
    return;
  }
  printDiff(diff, contractLabel(targetDir));

  if (!options.yes) {
    console.log(pc.yellow('Dry run: no files were changed. Re-run with --yes to write .ai/db_schema.json.\n'));
    return;
  }
  if (refuseHeadless('nativ db sync --yes')) return;

  const filePath = writeContractSchema(targetDir, result.status, result.tables);
  const count = result.tables.length;
  const isCollection = result.status.entityType === 'collection';
  const entityWord = isCollection ? (count === 1 ? 'collection' : 'collections') : (count === 1 ? 'table' : 'tables');
  console.log(pc.green(`✔ Wrote ${count} ${entityWord} (structure only, no credentials) to ${path.relative(targetDir, filePath)}\n`));
}

export interface BrowserCommand {
  command: string;
  args: string[];
  options: SpawnOptions;
}

// Windows: cmd joins args raw, so the quoted title and URL must not be re-escaped.
export function browserCommand(
  url: string,
  platform: NodeJS.Platform,
  windowsOpener: string | null = null,
): BrowserCommand {
  const protocol = new URL(url).protocol;
  if (protocol !== 'http:' && protocol !== 'https:') {
    throw new Error(`Refusing to open a non-http URL: ${protocol}`);
  }
  const base: SpawnOptions = { stdio: 'ignore', detached: true, windowsHide: true };
  if (platform === 'win32') {
    return {
      command: 'cmd',
      args: ['/c', 'start', '""', `"${url}"`],
      options: { ...base, windowsVerbatimArguments: true },
    };
  }
  if (platform === 'linux' && windowsOpener) {
    const quoted = url.replace(/'/g, "''");
    return {
      command: windowsOpener,
      args: ['-NoProfile', '-NonInteractive', '-Command', `Start-Process '${quoted}'`],
      options: base,
    };
  }
  const command = platform === 'darwin' ? 'open' : 'xdg-open';
  return { command, args: [url], options: base };
}

const WSL_POWERSHELL = '/mnt/c/Windows/System32/WindowsPowerShell/v1.0/powershell.exe';

// WSL often lacks the Windows folders on PATH, so use the full path when it exists.
export function windowsOpener(wsl: boolean, exists: (file: string) => boolean): string | null {
  if (!wsl) return null;
  return exists(WSL_POWERSHELL) ? WSL_POWERSHELL : null;
}

export function isWsl(env: NodeJS.ProcessEnv, release: string): boolean {
  if (env.WSL_DISTRO_NAME) return true;
  return release.toLowerCase().includes('microsoft');
}

export function launchLines(url: string, keyed: boolean): string[] {
  const lines = ['  Open the Studio:', url];
  if (!keyed) lines.push(pc.dim('  Headless start: decisions stay with the CLI for this run.'));
  return lines;
}

export function openBrowser(url: string): void {
  let reported = false;
  const onFailure = (): void => {
    if (reported) return;
    reported = true;
    console.log('  Could not open a browser. Open the link above.');
  };
  try {
    const { command, args, options } = browserCommand(
      url,
      process.platform,
      windowsOpener(isWsl(process.env, os.release()), fs.existsSync),
    );
    const child = spawn(command, args, options);
    child.on('error', onFailure);
    child.on('exit', (code) => {
      if (code) onFailure();
    });
    child.unref();
  } catch {
    onFailure();
  }
}

export interface CoreStart {
  handle: StudioServerHandle;
  human: HumanSession;
  interactive: boolean;
}

/** Starts Core on loopback for the new Studio's host. Headless starts get no key. */
export async function startCore(targetDir: string, port?: number): Promise<CoreStart> {
  const interactive = isInteractive();
  const human = createStudioSession({ headless: !interactive });
  const version = packageVersion();
  const html = () => renderStudioHtml({ version });
  const handle = await startStudioServer({ port, cwd: targetDir, html, human });
  return { handle, human, interactive };
}

/** Reads --port; prints the error and sets the exit code when it is not a port number. */
export function parsePortOption(value: string | undefined, fallback: number): number | null {
  const port = value ? Number.parseInt(value, 10) : fallback;
  if (Number.isInteger(port) && port >= 0 && port <= 65535) return port;
  console.error(pc.red(`\n✖ Invalid --port "${value}".\n`));
  process.exitCode = 1;
  return null;
}

/** Signals that stop a running Studio. SIGHUP means the terminal was closed. */
export const STOP_SIGNALS = ['SIGINT', 'SIGTERM', 'SIGHUP'] as const;

/** After SIGHUP the terminal may be gone, so a write failing with EIO or EPIPE is ignored. */
export function printStopLine(line: string, signal: string): void {
  try {
    console.log(line);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (signal === 'SIGHUP' && (code === 'EIO' || code === 'EPIPE')) return;
    throw err;
  }
}

export async function runDbUi(targetDirArg?: string, options: { port?: string; open?: boolean } = {}): Promise<void> {
  const targetDir = resolveDir(targetDirArg);
  const port = parsePortOption(options.port, DEFAULT_STUDIO_PORT);
  if (port === null) return;

  const version = packageVersion();
  let handle;
  let human;
  try {
    ({ handle, human } = await startCore(targetDir, port));
  } catch (err) {
    console.error(pc.red(`\n✖ Failed to start DB Studio: ${err instanceof Error ? err.message : String(err)}\n`));
    process.exitCode = 1;
    return;
  }

  const conns = resolveConnections(targetDir);
  console.log(pc.bold(pc.cyan(`\nNativ DB Studio v${version}`)));
  const describeSource = (c: typeof conns.dev): string =>
    !c
      ? ''
      : c.synthesized
        ? ` [synthesized from ${keyFamily(c.sourceKey)}]`
        : c.detectedFromExample
          ? ` (from ${c.sourceKey} in ${c.exampleFile ?? '.env.example'})`
          : c.sourceKey
            ? ` (${c.sourceKey})`
            : '';
  const devSource = describeSource(conns.dev);
  const prodSource = describeSource(conns.prod);
  console.log(pc.dim(`  Dev:  ${conns.dev ? `${conns.dev.maskedUrl}${devSource}` : 'not configured'}`));
  console.log(pc.dim(`  Prod: ${conns.prod ? `${conns.prod.maskedUrl}${prodSource}` : 'not configured'}`));
  console.log(pc.dim('  Credentials stay in this process only. Press Ctrl+C to stop.\n'));

  const launchUrl = human.launchUrl(`http://127.0.0.1:${handle.port}/`);
  for (const line of launchLines(launchUrl, human.keyed)) console.log(line);
  console.log('');
  if (options.open !== false) openBrowser(launchUrl);

  await new Promise<void>((resolve) => {
    const shutdown = (signal: string): void => {
      for (const name of STOP_SIGNALS) process.off(name, shutdown);
      printStopLine(pc.dim('\nStopping DB Studio…'), signal);
      handle.server.closeAllConnections?.();
      handle.close().then(resolve, resolve);
    };
    for (const name of STOP_SIGNALS) process.on(name, shutdown);
  });
}
