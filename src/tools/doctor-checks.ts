import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import {
  resolveState, statePath, describeStatePath, redactSecrets, resolvePluginsRoot, installedPluginsFor,
} from '../modules/state/index.js';
import {
  parseJsonLoose, loadEnforcementMode, readStoredEnforcement, checkConfigSafety, checkPluginHooks, checkSecretCoverage,
  collectCommandEntries, checkCommandPaths, checkContractDrift,
} from '../modules/guards/index.js';
import {
  SETUP_CLI_BINARIES, ANTIGRAVITY_HOOK_KEY, MCP_SERVER_NAME, AGENT_FILES, PLUGIN_INSTALL_STEP, firstToken,
  pluginInstalled,
} from '../modules/setup/index.js';
import { HOOK_KIND_PATTERN, type CheckStatus } from '../modules/setup/index.js';
import { loadSettings, loadProfile } from '../modules/settings/index.js';
import { apiKeyVariable, checkAccess, PROVIDER_IDS, checkRoleModels } from '../modules/execution/index.js';
import { lastHookRuns } from '../modules/insights/index.js';
import type { AccessResult, AccessMap, ProviderDeps } from '../modules/execution/index.js';

export type { CheckStatus };

export interface DoctorCheck {
  id: string;
  status: CheckStatus;
  message: string;
  /** True when `nativ doctor --fix` (which runs setup) can repair it. */
  fixable?: boolean;
  /** Safety items only: how serious a non-ok finding is. Does not change `status`. */
  severity?: 'warn' | 'risk';
}


export function defaultRunVersion(command: string, args: string[]): { ok: boolean; output: string } {
  try {
    // The Windows shims (nativ.cmd, npx.cmd) only start through a shell.
    const result = spawnSync(command, [...args, '--version'], {
      encoding: 'utf8',
      timeout: 20_000,
      shell: process.platform === 'win32',
    });
    const text = `${result.stdout ?? ''}${result.stderr ?? ''}`.trim();
    return { ok: result.status === 0, output: text.split(/\r?\n/)[0] ?? '' };
  } catch (err) {
    return { ok: false, output: err instanceof Error ? err.message : String(err) };
  }
}

export function defaultMcpList(cwd: string): string | null {
  try {
    const result = spawnSync('claude', ['mcp', 'list'], {
      cwd,
      encoding: 'utf8',
      timeout: 60_000,
      shell: process.platform === 'win32',
    });
    return result.status === 0 ? `${result.stdout ?? ''}` : null;
  } catch {
    return null;
  }
}

/**
 * Reads Claude Code's own view of the nativ MCP server. A `nativ` server registered in the user's local or
 * user scope silently shadows the project's `.mcp.json`, so setup can succeed while Claude runs something else.
 */
export function analyzeMcpList(text: string): DoctorCheck[] {
  const checks: DoctorCheck[] = [];
  const lines = text.split(/\r?\n/).map((l) => l.trim());
  // The plugin's server is listed as plugin:nativ:<server>, a project or user one as nativ.
  const line = lines.find((l) => /^nativ:/.test(l)) ?? lines.find((l) => /^plugin:nativ:[\w.-]+:/.test(l));
  if (!line) {
    checks.push({ id: 'mcp-listed', status: 'warn', message: 'Claude Code lists no nativ MCP server here, from the ' +
      'plugin or the project. Check that the plugin is enabled (/plugin), or that the project .mcp.json is approved ' +
      '(enabledMcpjsonServers) and the workspace is trusted.' });
  } else if (/Connected/.test(line)) {
    checks.push({ id: 'mcp-connected', status: 'ok', message: `Claude Code connects to the nativ MCP server ` +
      `(${line.replace(/\s+-\s+.*$/, '').trim()})` });
  } else if (/Pending approval/i.test(line)) {
    // A new project's .mcp.json is not started until the user approves it. That is the expected first state.
    checks.push({ id: 'mcp-pending', status: 'warn', message: 'The nativ MCP server is waiting for your approval. ' +
      'Open `claude` in this folder and approve it; nothing is wrong with the setup.' });
  } else if (/Needs authentication/i.test(line)) {
    checks.push({ id: 'mcp-auth', status: 'warn', message: `Claude Code says the nativ MCP server needs ` +
      `authentication: ${line.trim()}` });
  } else if (/Not checked/i.test(line)) {
    // Claude Code skips servers in a folder it does not trust yet; that is a setup step, not a failure.
    checks.push({ id: 'mcp-untrusted', status: 'warn', message: 'Claude Code has not checked the nativ MCP ' +
      'server because this folder is not trusted yet. Open `claude` here and accept the trust prompt.' });
  } else {
    checks.push({ id: 'mcp-connected', status: 'fail', message: `Claude Code lists the nativ MCP server but it is ` +
      `not connected: ${line.trim()}` });
  }
  // eslint-disable-next-line no-control-regex
  const plain = text.replace(/\u001b\][^\u0007\u001b]*(?:\u0007|\u001b\\)/g, '');
  const conflict = /Server "nativ" is defined in multiple scopes[^\n]*/.exec(plain);
  if (conflict) {
    checks.push({
      id: 'mcp-scope-conflict',
      status: 'warn',
      message: `${conflict[0].trim()} The other scope wins over the project .mcp.json. Remove the one you do not ` +
        `want, e.g. \`claude mcp remove nativ -s local\`.`,
    });
  }
  return checks;
}

const HOOK_CLI_LABELS: Record<string, string> = {
  claude: 'Claude Code', codex: 'Codex CLI', gemini: 'Gemini CLI', cursor: 'Cursor', opencode: 'OpenCode',
  antigravity: 'Antigravity',
};

// What to try when a CLI's hooks are in place but have never reported a run.
const SILENT_HINTS: Record<string, string> = {
  claude: 'Start a Claude Code session in this project; if this stays, check the nativ plugin with /plugin.',
  codex: 'Codex ignores them until you trust them: run codex, type /hooks and choose Trust.',
  gemini: 'Gemini documents no switch for hooks; check that its hooks are on.',
};

function ago(ms: number): string {
  const minutes = Math.floor(ms / 60_000);
  if (minutes < 1) return 'less than a minute ago';
  if (minutes < 60) return `${minutes} minute${minutes === 1 ? '' : 's'} ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return `${hours} hour${hours === 1 ? '' : 's'} ago`;
  return `${Math.floor(hours / 24)} days ago`;
}

/** The CLIs whose nativ hooks are in place, read from the hook and plugin checks already made. */
export function hookedClis(checks: DoctorCheck[]): string[] {
  const clis = checks.flatMap((c) => {
    if (c.status !== 'ok') return [];
    if (c.id === 'claude-plugin') return ['claude'];
    return /^hooks:([a-z]+)$/.exec(c.id)?.[1] ?? [];
  });
  return [...new Set(clis)];
}

/**
 * When each hooked CLI last reported a hook run, from the activity log: proof that its hooks run, not only
 * that their config is in place. A CLI that never reported is information, never a failure.
 */
export function heartbeatChecks(root: string, clis: string[], now = Date.now()): DoctorCheck[] {
  if (!clis.length) return [];
  const runs = lastHookRuns(root, clis);
  return clis.map((cli) => {
    const label = HOOK_CLI_LABELS[cli] ?? cli;
    const id = `heartbeat:${cli}`;
    const at = runs[cli];
    if (at) return { id, status: 'ok', message: `${label} hooks ran ${ago(now - Date.parse(at))}` };
    const update = `Use ${label} in this project once; if this stays, run \`nativ update --cli ${cli}\`.`;
    const hint = SILENT_HINTS[cli] ?? update;
    return { id, status: 'info', message: `${label} hooks are in place but have not reported a run yet. ${hint}` };
  });
}

const AGY_EVENTS: Record<string, string> = {
  SessionStart: 'context',
  PreToolUse: 'check',
  PostToolUse: 'event',
  PreInvocation: 'inbox',
  Stop: 'inbox',
};
const AGY_FIX = 'Run `nativ update --cli antigravity`';

function agyCommands(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const nested = (item: any): unknown[] => [item?.command, ...(item?.hooks ?? []).map((h: any) => h?.command)];
  return value.flatMap(nested).filter((c): c is string => typeof c === 'string');
}

function agyWarn(message: string): DoctorCheck[] {
  return [{ id: 'hooks:antigravity', status: 'warn', message: `Antigravity: ${message}` }];
}

/** Antigravity (agy): the nativ key in .agents/hooks.json, switched on, with each event. No agy: no finding. */
export function checkAntigravityHooks(root: string, hasBinary: (name: string) => boolean): DoctorCheck[] {
  if (!hasBinary(SETUP_CLI_BINARIES.antigravity)) return [];
  let entry: any;
  try {
    const text = fs.readFileSync(path.join(root, '.agents', 'hooks.json'), 'utf8');
    entry = (parseJsonLoose(text) as Record<string, any>)[ANTIGRAVITY_HOOK_KEY];
  } catch {
    return agyWarn(`.agents/hooks.json is missing or unreadable. ${AGY_FIX}.`);
  }
  if (!entry) return agyWarn(`the nativ hook entry is missing. ${AGY_FIX}.`);
  if (entry.enabled === false) {
    return agyWarn(`the nativ hooks are switched off, so Antigravity ignores them. ${AGY_FIX} to turn them on.`);
  }
  const hasKind = (event: string, kind: string): boolean =>
    agyCommands(entry[event]).some((c) => new RegExp(`hook ${kind}\\b`).test(c));
  const missing = Object.entries(AGY_EVENTS).filter(([e, k]) => !hasKind(e, k)).map(([e]) => e);
  if (missing.length) return agyWarn(`nativ hooks missing for ${missing.join(', ')}. ${AGY_FIX}.`);
  const relative = Object.keys(AGY_EVENTS).some((e) =>
    agyCommands(entry[e]).some((c) => !path.isAbsolute(firstToken(c))));
  if (relative) {
    return agyWarn(`a nativ hook command is not an absolute path, so it may not run. ${AGY_FIX}.`);
  }
  return [{ id: 'hooks:antigravity', status: 'ok', message: 'Antigravity: nativ hooks present and on' }];
}

function accessLine(result: AccessResult): string {
  const via = result.via ? ` via ${result.via}` : '';
  const expires = result.expiresAt ? `, expires ${result.expiresAt}` : '';
  return `${result.id}: ${result.state}${via}${expires}${storeHint(result)}`;
}

// An API route the store cannot answer for says why and names the variable that works without it.
function storeHint(result: AccessResult): string {
  const store = result.state === 'unreachable' ? result.sources?.['credential store'] : undefined;
  const variable = apiKeyVariable(result.id);
  if (!store) return '';
  return variable ? ` (${store}; set ${variable} instead)` : ` (${store})`;
}

/** Reports each provider's access, then a warning per role locked to a provider without access. */
export async function accessChecks(root: string, providerDeps?: ProviderDeps): Promise<DoctorCheck[]> {
  const checks: DoctorCheck[] = [];
  const access: AccessMap = {};
  for (const id of PROVIDER_IDS) {
    const result = await checkAccess(root, id, { ...providerDeps, readOnly: true });
    access[id] = result;
    checks.push({ id: `access:${id}`, status: 'info', message: accessLine(result) });
  }
  let issues;
  try {
    issues = checkRoleModels(loadSettings(root), access, {});
  } catch (err) {
    const why = err instanceof Error ? err.message : String(err);
    checks.push({ id: 'roles-settings', status: 'warn', message: `Locked roles were not checked: ${why}` });
    return checks;
  }
  for (const issue of issues) {
    checks.push({ id: `locked:${issue.role}`, status: 'warn', message: issue.message });
  }
  return checks;
}

const LEGACY_KEYS = [
  { key: ['providers'], replacement: 'roles.<role>.provider', kind: 'read as a fallback' },
  { key: ['models'], replacement: 'roles.<role>.model', kind: 'read as a fallback' },
  { key: ['workerModels'], replacement: 'roles.worker.model', kind: 'ignored' },
  { key: ['review', 'models'], replacement: 'roles.<role>.model', kind: 'ignored' },
  { key: ['queue', 'checkModel'], replacement: 'roles.verifier.model', kind: 'ignored' },
  { key: ['queue', 'fixModel'], replacement: 'roles.worker.model', kind: 'ignored' },
];

function readConfig(root: string): Record<string, unknown> | null {
  const file = statePath(resolveState(root), 'config');
  if (!fs.existsSync(file)) return null;
  try {
    const data = JSON.parse(fs.readFileSync(file, 'utf8'));
    return data && typeof data === 'object' && !Array.isArray(data) ? data : null;
  } catch {
    return null;
  }
}

/** Names each legacy settings key found in .nativ/config.json and the key that replaces it. */
export function legacyKeyChecks(root: string): DoctorCheck[] {
  const config = readConfig(root);
  if (!config) return [];
  const checks: DoctorCheck[] = [];
  const shown = describeStatePath(resolveState(root), 'config');
  for (const { key, replacement, kind } of LEGACY_KEYS) {
    let node: unknown = config;
    for (const part of key) {
      node = node && typeof node === 'object' ? (node as Record<string, unknown>)[part] : undefined;
    }
    if (node === undefined) continue;
    const name = key.join('.');
    checks.push({
      id: `legacy-key:${name}`,
      status: 'warn',
      message: `${name} in ${shown} is ${kind}. Use ${replacement} instead.`,
    });
  }
  return checks;
}

function readJsonFile(file: string): Record<string, any> | null {
  try {
    const parsed = parseJsonLoose(fs.readFileSync(file, 'utf8'));
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, any>) : null;
  } catch {
    return null;
  }
}

/** True when the project holds nativ-managed Claude files: hooks, a nativ MCP entry or role agents. */
/** Information only: names the backend languages whose API routes drift cannot read. */
export function apiDriftChecks(root: string): DoctorCheck[] {
  const notChecked = checkContractDrift(root, { ui: false }).api.notChecked ?? [];
  if (!notChecked.length) return [];
  return [{
    id: 'contracts:drift',
    status: 'info',
    message: 'API drift is checked for JavaScript and TypeScript. '
      + `Not checked in this project: ${notChecked.join(', ')}.`,
  }];
}

export function hasClaudeProjectFiles(root: string): boolean {
  const settingsFile = path.join(root, '.claude', 'settings.json');
  const settings = fs.existsSync(settingsFile) ? fs.readFileSync(settingsFile, 'utf8') : '';
  if (new RegExp(`\\bhook (${HOOK_KIND_PATTERN})\\b`).test(settings)) return true;
  const mcp = readJsonFile(path.join(root, '.mcp.json'));
  if (mcp?.mcpServers?.[MCP_SERVER_NAME]) return true;
  return AGENT_FILES.some((f) => fs.existsSync(path.join(root, '.claude', 'agents', f)));
}

/** The Claude plugin step: a note on the opt-in layout, or the plugin check when the project has no files. */
export function claudePluginChecks(root: string, options: SafetyOptions = {}): DoctorCheck[] {
  if (hasClaudeProjectFiles(root)) {
    return [{ id: 'claude-plugin', status: 'info', message: 'This project keeps Claude files of its own. The ' +
      'recommended path is the nativ plugin plus `nativ unsetup`.' }];
  }
  if (pluginInstalled(options.home ?? os.homedir())) {
    return [{ id: 'claude-plugin', status: 'ok', message: 'The nativ Claude plugin is installed.' }];
  }
  return [{ id: 'claude-plugin', status: 'info', message: PLUGIN_INSTALL_STEP }];
}

export interface SafetyOptions {
  /** Home folder holding the user's .claude settings; tests pass a temp folder. */
  home?: string;
  /** Folder with hooks/hooks.json of the nativ plugin, when known. */
  pluginRoot?: string;
  /** Environment for finding the plugins folder; tests pass a temp one. */
  env?: Record<string, string | undefined>;
  /** The nativ install folder, whose absolute hook commands are trusted. */
  installRoot?: string;
  /** Names of ignored, untracked files; injectable for tests. */
  listIgnored?: (root: string) => string[] | null;
}

interface SafetyLike {
  id: string;
  severity: string;
  message: string;
  fix: string;
}

export function defaultListIgnored(root: string): string[] | null {
  const args = ['ls-files', '--others', '--ignored', '--exclude-standard'];
  const result = spawnSync('git', args, { cwd: root, encoding: 'utf8', timeout: 20_000 });
  if (result.status !== 0) return null;
  return result.stdout.split(/\r?\n/).filter(Boolean);
}

// Raw command text can hold secrets, so every message is redacted. Fix hints show, never apply.
function safetyCheck(f: SafetyLike): DoctorCheck {
  const status: CheckStatus = f.severity === 'ok' ? 'ok' : 'warn';
  const fix = f.fix ? ` Fix: ${f.fix}` : '';
  const check: DoctorCheck = {
    id: `safety:${f.id}`, status, message: redactSecrets(`${f.message}${fix}`), fixable: false,
  };
  if (status === 'warn') check.severity = f.severity === 'risk' ? 'risk' : 'warn';
  return check;
}

// The folder Claude Code installed the nativ plugin into, or undefined when it is not installed.
function installedPluginRoot(root: string, home: string, env: SafetyOptions['env']): string | undefined {
  const pluginsRoot = resolvePluginsRoot(env ?? process.env, home);
  const nativ = installedPluginsFor(pluginsRoot, root).find((r) => r.id.startsWith('nativ@'));
  return nativ?.installPath;
}

function pluginHooksFile(pluginRoot: string | undefined): unknown {
  if (!pluginRoot) return null;
  return readJsonFile(path.join(pluginRoot, 'hooks', 'hooks.json'));
}

// Missing or disabled hooks mean no enforcement, so they count as risk.
function hookSeverity(f: SafetyLike): SafetyLike {
  if (f.severity === 'error') return { ...f, severity: 'risk' };
  if (f.severity === 'warning') return { ...f, severity: 'warn' };
  return f;
}

/** Safety group: report only. `doctor --fix` never applies these. */
export function safetyChecks(root: string, options: SafetyOptions = {}): DoctorCheck[] {
  const home = options.home ?? os.homedir();
  const pluginRoot = options.pluginRoot ?? installedPluginRoot(root, home, options.env);
  const files: Array<[string, string]> = [
    ['user', path.join(home, '.claude', 'settings.json')],
    ['project', path.join(root, '.claude', 'settings.json')],
    ['local', path.join(root, '.claude', 'settings.local.json')],
  ];
  const scopes = files.map(([scope, file]) => ({ scope, settings: readJsonFile(file) }));
  const present = scopes.filter((s) => s.settings !== null);
  const findings: SafetyLike[] = checkConfigSafety({
    scopes: present,
    // A stored off reads as warn at run time, but the doctor still reports it as a risk.
    enforcement: readStoredEnforcement(root) === 'off' ? 'off' : loadEnforcementMode(root),
    prototype: loadProfile(root) === 'prototype',
  });
  const hookFindings = checkPluginHooks({
    pluginHooks: pluginHooksFile(pluginRoot),
    settings: present.map((s) => s.settings),
  });
  // Without a known plugin folder, a missing hooks file proves nothing.
  const knownHooks = hookFindings.filter((f) => pluginRoot || f.id !== 'plugin-hooks-missing');
  findings.push(...knownHooks.map(hookSeverity));

  const entries = [
    ...present.flatMap((s) => collectCommandEntries(s.settings, `${s.scope} settings`)),
    ...collectCommandEntries(readJsonFile(path.join(root, '.mcp.json')), 'project .mcp.json'),
  ];
  const installRoot = options.installRoot ?? path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
  findings.push(...checkCommandPaths(entries, {
    projectRoot: root, pluginRoot, installRoot,
  }));

  const checks = findings.map(safetyCheck);
  const names = (options.listIgnored ?? defaultListIgnored)(root);
  if (names === null) {
    checks.push({ id: 'safety:secret-coverage', status: 'info', message: 'Secret file coverage was not ' +
      'checked: git could not list ignored files.' });
    return checks;
  }
  return [...checks, ...checkSecretCoverage(names).map(safetyCheck)];
}
