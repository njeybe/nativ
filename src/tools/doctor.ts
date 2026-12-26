import fs from 'node:fs';
import pc from 'picocolors';
import {
  resolveState, statePath, describeStatePath, resolveProjectRoot, isPlaceholderCheck,
  NO_REAL_CHECK, SET_CHECK_HINT,
} from '../modules/state/index.js';
import { planStore } from '../modules/plan/index.js';
import {
  loadEnforcementMode, readStoredEnforcement, parseJsonLoose, findGenericKeys, genericKeyMessage,
} from '../modules/guards/index.js';
import {
  applySetup, defaultHasBinary, planSetup, checkCliHooks, checkHarnessIntegrity,
  planAgentFiles, staleAgentFiles, getTemplatesDir,
} from '../modules/setup/index.js';
import type { SetupOptions, CheckStatus } from '../modules/setup/index.js';
import { loadSettings, loadProfile, enabledParts, isPartEnabled, PART_IDS } from '../modules/settings/index.js';
import { checkCodeStyle } from '../modules/contracts/index.js';
import { checkInstructionDrift } from '../modules/gate/index.js';
import { createProviders, providerCooldownRemaining } from '../modules/execution/index.js';
import type { ProviderDeps } from '../modules/execution/index.js';
import {
  safetyChecks, accessChecks, checkAntigravityHooks, claudePluginChecks, hasClaudeProjectFiles,
  defaultMcpList, defaultRunVersion, analyzeMcpList, legacyKeyChecks, heartbeatChecks, hookedClis,
  apiDriftChecks,
} from './doctor-checks.js';
import type { DoctorCheck, SafetyOptions } from './doctor-checks.js';

export { analyzeMcpList, checkAntigravityHooks } from './doctor-checks.js';
export type { DoctorCheck, CheckStatus };

export interface DoctorReport {
  ok: boolean;
  root: string;
  fixed: string[];
  checks: DoctorCheck[];
  parts: { on: string[]; off: string[] };
}

export interface DoctorOptions extends SetupOptions {
  fix?: boolean;
  json?: boolean;
  /** Also ask Claude Code itself (`claude mcp list`, a few seconds): is nativ connected, not shadowed. */
  deep?: boolean;
  /** Returns the text of `claude mcp list`, or null when it could not run; injectable for tests. */
  mcpList?: (cwd: string) => string | null;
  /** Runs `<command> --version`; injectable so tests need no real binaries. */
  runVersion?: (command: string, args: string[]) => { ok: boolean; output: string };
  providerDeps?: ProviderDeps;
  /** Safety group inputs: home folder, plugin folder, ignored-file lister. */
  safety?: SafetyOptions;
}

const OPEN_STATUSES = ['pending', 'in_progress', 'blocked'];

/** The first open code task still on the starter check; docs and manual tasks need none. */
// A plan that is valid JSON but incomplete counts as having no tasks at that point.
function firstOpenStarterTask(root: string) {
  const plan = planStore.readPlan(root);
  const milestones = Array.isArray(plan?.milestones) ? plan.milestones : [];
  const tasks = milestones.flatMap((milestone) => Array.isArray(milestone?.tasks) ? milestone.tasks : [])
    .filter((task) => task !== null && typeof task === 'object');
  return tasks.find((task) => OPEN_STATUSES.includes(task.status) &&
    isPlaceholderCheck(task.verificationCommand) &&
    task.verificationKind !== 'docs' && task.verificationKind !== 'manual');
}

/** Collects every check without changing anything. */
export async function collectChecks(root: string, options: DoctorOptions = {}): Promise<DoctorCheck[]> {
  const checks: DoctorCheck[] = [];
  const add = (id: string, status: CheckStatus, message: string, fixable = false) =>
    checks.push({ id, status, message, fixable });
  const hasBinary = options.hasBinary ?? defaultHasBinary;
  const runVersion = options.runVersion ?? defaultRunVersion;

  const loc = resolveState(root);
  const planFile = statePath(loc, 'plan');
  const planShown = describeStatePath(loc, 'plan');
  if (loc.mode === 'unmanaged') {
    // Nothing else can be checked, and no path may point into the folder.
    add('project', 'fail', 'This folder is not a nativ project yet. Run nativ init.');
    return checks;
  }
  if (!fs.existsSync(planFile)) {
    add('project', 'fail', `No plan at ${planShown}. Run \`nativ init\` first.`);
  } else {
    try {
      parseJsonLoose(fs.readFileSync(planFile, 'utf8'));
      add('project', 'ok', `Workflow found at ${planShown}`);
    } catch (err) {
      // Enforcement cannot see the active task in a plan it cannot read, so this must never be a quiet state.
      add('project', 'fail', `${planShown} cannot be parsed ` +
        `(${err instanceof Error ? err.message : String(err)}). Role enforcement cannot see the active task until it ` +
          `is fixed.`);
    }
  }

  // Claude Code itself
  if (hasBinary('claude')) {
    const version = runVersion('claude', []);
    add('claude', version.ok ? 'ok' : 'warn', version.ok ? `Claude Code found (${version.output})` : 'The claude ' +
      'executable is on PATH but did not run.');
  } else {
    add('claude', 'warn', 'Claude Code (`claude`) is not on PATH. Install it from https://claude.com/claude-code; ' +
      'nativ still works without it for the CLI.');
  }

  // How the generated config will start nativ
  // No Claude files: the plugin delivers them, so their absence is not drift.
  const projectFiles = hasClaudeProjectFiles(root);
  const plan = planSetup(root, { ...options, projectFiles });
  const invocation = plan.invocation;
  const cli = [invocation.command, ...invocation.prefixArgs];
  if (!invocation.portable) {
    add('cli-portable', 'warn', 'The nativ command points at an absolute path on this machine. Install nativ ' +
      'globally or run `nativ setup --command "npx -y @njeybe/nativ"`.');
  }
  const version = runVersion(invocation.command, invocation.prefixArgs);
  add('cli-runs', version.ok ? 'ok' : 'fail', version.ok ? `\`${cli.join(' ')}\` runs ` +
    `(${version.output})` : `\`${cli.join(' ')}\` does not run: ${version.output || 'no output'}. The hooks and MCP ` +
      `server would fail.`);

  // Generated assets: whatever setup would still change is drift
  for (const change of plan.changes) {
    if (change.path === '.gitignore' && change.action !== 'unchanged') {
      const what = change.action === 'created' ? 'has no' : 'has an outdated';
      add('gitignore', 'warn', `.gitignore ${what} nativ block, so generated files may be committed by accident`, true);
    } else if (change.action === 'created') add(`asset:${change.path}`, 'fail', `${change.path} is missing`, true);
    else if (change.action === 'updated') add(`asset:${change.path}`, 'warn', `${change.path} is out of ` +
      `date${change.detail ? ` (${change.detail})` : ''}`, true);
    else if (change.action === 'skipped') add(`asset:${change.path}`, 'warn', `${change.path}: ` +
      `${change.detail ?? 'not managed by nativ'}`);
    else if (change.detail) add(`asset:${change.path}`, 'info', `${change.path}: ${change.detail}`);
  }
  if (plan.gitRmCommand) add('gitignore-tracked', 'info', `nativ files are already tracked by git. To stop tracking ` +
    `them, run: ${plan.gitRmCommand}`);
  if (!plan.changes.some((c) => c.action === 'created' || c.action === 'updated')) add('assets', 'ok', 'MCP server, ' +
    'hooks, permissions, agents and directives are in place');

  // Claude Code's own view (opt-in: it connects to every configured MCP server)
  if (options.deep && hasBinary('claude')) {
    const listing = (options.mcpList ?? defaultMcpList)(root);
    if (listing === null) add('mcp-listed', 'warn', '`claude mcp list` could not run, so the live MCP connection was ' +
      'not checked.');
    else for (const c of analyzeMcpList(listing)) checks.push(c);
  }

  // Trust: Claude Code ignores a project's permissions.allow (and may skip its hooks) until the folder is trusted
  add('trust', 'info', 'Open Claude Code in this folder once and accept the trust dialog, otherwise project ' +
    'permissions.allow entries are ignored.');

  // Enforcement
  const storedOff = readStoredEnforcement(root) === 'off';
  const mode = loadEnforcementMode(root);
  const warnOutsidePrototype = mode === 'warn' && loadProfile(root) !== 'prototype';
  if (storedOff) {
    add('enforcement', 'warn', 'Role enforcement is off: nothing stops an agent editing outside its task.');
  } else if (warnOutsidePrototype) {
    add('enforcement', 'warn', 'Role enforcement is warn: edits outside a task are only reported. ' +
      'Only the prototype profile expects this; set enforcement to block.');
  } else {
    add('enforcement', 'ok', `Role enforcement is ${mode}`);
  }

  // The harness itself: guardrail overrides, secrets in agent-read files, role guides, waiting lessons
  const parts = loadSettings(root).parts;
  const isGuide = (id: string) => id.startsWith('role-guides');
  for (const f of checkHarnessIntegrity(root, { templatesDir: options.templatesDir })) {
    if (isGuide(f.id) && !isPartEnabled(parts, 'roles')) continue;
    add(f.id, f.status, f.message);
  }
  if (isPartEnabled(parts, 'style')) {
    for (const f of checkCodeStyle(root)) add(f.id, f.status, f.message);
  }
  const starterTask = firstOpenStarterTask(root);
  if (starterTask) {
    add('checks:placeholder', 'warn', `${NO_REAL_CHECK}: ${starterTask.id} (${starterTask.title}) still has ` +
      `the starter check. ${SET_CHECK_HINT}`);
  }

  // nativ hooks on every installed CLI
  for (const f of checkCliHooks(root, hasBinary)) {
    if (f.id === 'hooks:claude' && !projectFiles) continue;
    add(f.id, f.status, f.message);
  }
  for (const c of claudePluginChecks(root, options.safety)) checks.push(c);
  const stale = staleAgentFiles(planAgentFiles(root, getTemplatesDir(), loadSettings(root).roles));
  if (stale.length > 0) {
    add('agents:stale', 'warn', `Local agent files are older than the current template: ` +
      `${stale.join(', ')}. Run \`nativ update\` to refresh them.`);
  }
  for (const f of checkAntigravityHooks(root, hasBinary)) add(f.id, f.status, f.message);
  // Proof the hooks run, not only that they are configured: each hooked CLI's last reported run.
  for (const c of heartbeatChecks(root, hookedClis(checks))) checks.push(c);

  // Other tools' rule files against AGENTS.md
  const drift = checkInstructionDrift(root);
  const warned = new Set(drift.findings.filter((f) => f.severity === 'warn').map((f) => f.file));
  if (warned.size) {
    const noun = warned.size === 1 ? 'file' : 'files';
    add('instructions:drift', 'warn', `${warned.size} rule ${noun} contradict or drift from `
      + `AGENTS.md (${[...warned].join(', ')}). Run \`nativ check instructions\` for the lines.`);
  } else if (drift.files.length) {
    add('instructions:drift', 'ok', `Other tools' rule files agree with AGENTS.md (${drift.files.length} checked)`);
  }

  for (const c of apiDriftChecks(root)) checks.push(c);

  // Providers
  const providers = createProviders(options.providerDeps);
  const usable: string[] = [];
  for (const [id, provider] of Object.entries(providers)) {
    const cooling = providerCooldownRemaining(root, id as keyof typeof providers);
    if (provider.hasCredentials(root) && !cooling) usable.push(id);
    else if (cooling) add(`provider:${id}`, 'info', `${id} is cooling down after a limit ` +
      `(${Math.ceil(cooling / 60_000)} min left)`);
  }
  if (usable.length) add('providers', 'ok', `Triage can use: ${usable.join(', ')}`);
  else {
    add(
      'providers',
      'warn',
      'No AI provider is available for triage (sign in to Claude Code '
        + 'or set NATIV_GEMINI_API_KEY). The offline rules engine will be used.',
    );
  }

  for (const c of await accessChecks(root, options.providerDeps)) checks.push(c);
  for (const c of legacyKeyChecks(root)) checks.push(c);
  // Safety findings show fix hints only; they are never fixable by --fix.
  for (const c of safetyChecks(root, options.safety)) checks.push(c);

  const generic = findGenericKeys(root);
  if (generic.length) add('generic-keys', 'warn', genericKeyMessage(generic));

  return checks;
}

export interface DoctorRun {
  report: DoctorReport;
  /** The report as printable lines: JSON when options.json, else the human text. */
  lines: string[];
}

function reportLines(report: DoctorReport, options: DoctorOptions): string[] {
  if (options.json) return [JSON.stringify(report, null, 2)];
  const { checks, fixed } = report;
  const lines = [pc.bold(pc.cyan('\nnativ doctor')) + pc.dim(`  ${report.root}`)];
  const paint: Record<CheckStatus, (s: string) => string> = {
    ok: pc.green, warn: pc.yellow, fail: pc.red, info: pc.dim,
  };
  const mark: Record<CheckStatus, string> = { ok: '✔', warn: '⚠', fail: '✖', info: '·' };
  for (const c of checks) {
    const tag = c.fixable && !options.fix ? pc.dim('  (fixable)') : '';
    const label = c.severity ? `${c.severity}: ` : '';
    lines.push(paint[c.status](`  ${mark[c.status]} ${label}${c.message}`) + tag);
  }
  if (fixed.length) lines.push(pc.green(`\n✔ Repaired: ${fixed.join(', ')}`));
  const fixable = checks.filter((c) => c.fixable).length;
  const warned = checks.some((c) => c.status === 'warn');
  const repair = fixable ? ' Run `nativ doctor --fix` to repair what can be repaired.' : '';
  lines.push(
    report.ok
      ? pc.green(`\n✔ Healthy${warned ? ' (with warnings)' : ''}.\n`)
      : pc.red(`\n✖ Problems found.${repair}\n`),
  );
  return lines;
}

function partsOf(root: string): DoctorReport['parts'] {
  const on = enabledParts(loadSettings(root).parts);
  return { on, off: PART_IDS.filter((id) => !on.includes(id)) };
}

/** Runs the checks (and the repair with options.fix); prints nothing. */
export async function runDoctorChecks(
  targetDirArg?: string,
  options: DoctorOptions = {},
): Promise<DoctorRun> {
  const root = resolveProjectRoot(targetDirArg);
  const fixed: string[] = [];

  if (options.fix && resolveState(root).mode !== 'unmanaged') {
    const before = (await collectChecks(root, options)).filter((c) => c.fixable);
    if (before.length) {
      const result = applySetup(root, { ...options, projectFiles: hasClaudeProjectFiles(root) });
      for (const change of result.changes) {
        if (change.action === 'created' || change.action === 'updated') fixed.push(change.path);
      }
    }
  }

  const checks = await collectChecks(root, options);
  const report: DoctorReport = {
    ok: !checks.some((c) => c.status === 'fail'), root, fixed, checks, parts: partsOf(root),
  };
  return { report, lines: reportLines(report, options) };
}
