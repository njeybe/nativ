import fs from 'node:fs';
import path from 'node:path';
import pc from 'picocolors';
import { applySetup, type SetupOptions, type SetupResult } from '../core/setup-assets.js';
import { setupResultLines } from '../tools/init.js';
import { loadEnforcementMode, type EnforcementMode } from '../core/enforcement.js';
import { settingsWrite } from '../modules/settings/index.js';
import { adoptStraySettings, resolveState, LEGACY_DIRS } from '../modules/state/index.js';
import { offerUserDenyMirror, type InitCommandOptions } from './init.js';
import { refuseNonOwner } from './settings.js';

export interface SetupCommandOptions
  extends Pick<InitCommandOptions, 'interactive' | 'askYesNo' | 'home' | 'detectBinary'> {
  command?: string;
  enforcement?: string;
  dryRun?: boolean;
  force?: boolean;
  gitVisibility?: 'hidden' | 'shared';
  json?: boolean;
  /** Writes the Claude project files the plugin now delivers. */
  projectFiles?: boolean;
  /** Suppresses the report; `nativ init` prints its own. */
  quiet?: boolean;
}

const MODES: EnforcementMode[] = ['warn', 'block'];

interface StrayReport {
  from: string;
  to: string;
  moved: string[];
  kept: string[];
  dryRun: boolean;
}

// Older versions left .nativ/ in repos nativ does not manage; it moves by name, nothing is read.
function moveStraySettings(targetDir: string, dryRun?: boolean): StrayReport | null {
  const loc = resolveState(targetDir);
  if (loc.mode === 'legacy') return null;
  const from = path.join(loc.projectRoot, LEGACY_DIRS.settings);
  if (!fs.existsSync(from) || !fs.lstatSync(from).isDirectory()) return null;
  const report = { from, to: loc.settingsDir, dryRun: Boolean(dryRun) };
  if (dryRun) return { ...report, moved: fs.readdirSync(from), kept: [] };
  const { moved = [], kept = [] } = adoptStraySettings(loc.projectRoot, loc.settingsDir);
  return { ...report, moved, kept };
}

function printStray(report: StrayReport): void {
  const verb = report.dryRun ? 'Would move' : 'Moved';
  if (report.moved.length) {
    console.log(pc.green(`✔ ${verb} from ${report.from} to ${report.to}: ${report.moved.join(', ')}`));
  }
  if (report.kept.length) {
    const names = report.kept.join(', ');
    console.log(pc.yellow(`! Still in ${report.from}: ${names} (name taken, or the move failed). Merge by hand.`));
  }
}

export function printSetupResult(result: SetupResult): void {
  for (const line of setupResultLines(result)) console.log(line);
}

// Lowering a project from block to warn is owner-only; a first setup and a dry run stay free.
function lowersBlock(targetDir: string, options: SetupCommandOptions): boolean {
  if (options.enforcement !== 'warn' || options.dryRun) return false;
  if (!fs.existsSync(settingsWrite.projectConfigPath(targetDir))) return false;
  return loadEnforcementMode(targetDir) === 'block';
}

/**
 * `nativ setup`: writes the Claude Code configuration (.mcp.json, .claude/settings.json, .claude/agents/,
 * AGENTS.md, .nativ/config.json), merging into what exists and never overwriting user-authored content.
 * Safe to run any number of times.
 */
export async function runSetup(targetDirArg?: string, options: SetupCommandOptions = {}): Promise<SetupResult | null> {
  const targetDir = path.resolve(targetDirArg || process.cwd());

  if (options.enforcement !== undefined && !MODES.includes(options.enforcement as EnforcementMode)) {
    const message = `--enforcement must be one of: ${MODES.join(', ')}`;
    if (options.json) console.log(JSON.stringify({ ok: false, error: message }, null, 2));
    else console.error(pc.red(`\n✖ ${message}\n`));
    process.exitCode = 1;
    return null;
  }

  const lowering = lowersBlock(targetDir, options);
  if (lowering && refuseNonOwner('nativ setup --enforcement warn', options.interactive)) {
    const message = 'Only the owner can lower enforcement from block to warn, in a terminal.';
    if (options.json) console.log(JSON.stringify({ ok: false, error: message }, null, 2));
    return null;
  }

  const setupOptions: SetupOptions & { dryRun?: boolean; projectFiles?: boolean } = {
    command: options.command,
    enforcement: options.enforcement as EnforcementMode | undefined,
    force: options.force,
    gitVisibility: options.gitVisibility,
    dryRun: options.dryRun,
    projectFiles: options.projectFiles,
  };
  const stray = moveStraySettings(targetDir, options.dryRun);
  const result = applySetup(targetDir, setupOptions);

  if (options.json) {
    console.log(JSON.stringify({ ok: true, root: result.root, dryRun: result.dryRun, cli: result.invocation, changes: result.changes, warnings: result.warnings, stray }, null, 2));
    return result;
  }
  if (options.quiet) return result;

  console.log(pc.bold(pc.cyan(`\nnativ setup${result.dryRun ? ' (dry run)' : ''}`)) + pc.dim(`  ${result.root}`));
  if (stray) printStray(stray);
  printSetupResult(result);
  const changed = result.changes.filter((c) => c.action === 'created' || c.action === 'updated').length;
  console.log(
    changed
      ? pc.green(`\n✔ ${result.dryRun ? `${changed} change(s) pending` : `${changed} file(s) written`}.`) + pc.dim(' Restart Claude Code (or run /hooks) to load the hooks.\n')
      : pc.green('\n✔ Everything is already set up. Nothing changed.\n'),
  );
  if (!result.dryRun) await offerUserDenyMirror(options);
  return result;
}
