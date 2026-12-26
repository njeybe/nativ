import {
  LEGACY_DIRS, callerOf, resolveState, resolveStateHome, statePath,
} from '../modules/state/index.js';
import {
  REFUSAL, agentModelAlias, delegationReasonAt, lookupGrantKey, mintGrant, pmVerbInCompound,
  pmVerbOf, readClaudeVersion, roleEffort, roleEffortOutcome, spawnEffortRoleAt, spawnModelAt,
  type ClaudeVersionReader, type EffortOutcome, type GrantKeyDeps, type KeyProvider,
} from '../modules/guards/index.js';
import { resolveRole, resolveWorkerModel, type Effort, type SettingsRole } from '../modules/settings/index.js';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import pc from 'picocolors';
import {
  ARCHITECT_ROLE,
  ROLE_ENV,
  checkStateSecretAccess,
  evaluateHookPayload,
  homeShellWriteReason,
  homeStateHit,
  isSecretPath,
  stateShellWriteReason,
  isTaskUnlocked,
  loadInProgressTasks,
  worktreeTaskId,
  worktreeTaskFromPath,
  loadEnforcementMode,
  parseJsonLoose,
  type EnforcementMode,
} from '../core/enforcement.js';
import { resolveProjectRoot } from '../core/root-resolver.js';
import { denyMessage, stopDenies } from '../core/stop-flag.js';
import { checkWebCall } from '../core/web-guard.js';
import { credentialReadReason } from '../core/credential-read-guard.js';
import { isWorkerRole, shellEditReason } from '../core/shell-edit-guard.js';
import { recordRoleViolation }from '../core/telemetry.js';
import {
  detectDialect, formatHookAnswer, hookExitCode, isCursorPayload, isDialect, isReadTool, normalizeHookInput, readTargets,
  type HookAnswer, type HookDialect, type NormalizedHookInput,
} from '../core/hooks/dialect.js';
import { rawDenyReason, staticGuard, type StaticVerdict } from '../modules/state/index.js';
import {
  emitSpawnEvent, emitViolationEvent, helperModelMessage, recordHelperViolation, readStdin,
} from '../core/hooks/helper-model.js';

/** Payloads are a few hundred bytes; anything past this is not a hook call. */
const MAX_STDIN_BYTES = 1_000_000;

export interface HookCheckOptions {
  /** Stdin and stdout are injectable for tests. */
  input?: NodeJS.ReadableStream;
  output?: (text: string) => void;
  /** Forces a mode instead of reading .nativ/config.json. */
  mode?: EnforcementMode;
  role?: string;
  /** The calling CLI; without it the payload picks the dialect. */
  cli?: string;
  /** Replaces the static stage; tests use it to prove a throw denies. */
  staticStage?: (payload: Record<string, unknown>, dialect: HookDialect) => StaticVerdict | null;
  /** Process environment for caller identity; tests inject it. */
  env?: Record<string, string | undefined>;
  /** Reads the Claude Code version before an effort is added; tests inject one. */
  claudeVersion?: ClaudeVersionReader;
  /** Key for signing grants; tests inject a fixed one. */
  grantKey?: KeyProvider;
  /** Store and home for the default key lookup; tests inject them. */
  grantKeyDeps?: GrantKeyDeps;
}

type Raw = Record<string, unknown>;
const asRaw = (v: unknown): Raw => (v && typeof v === 'object' ? (v as Raw) : {});
const deny = (reason: string): HookAnswer => ({ kind: 'deny', reason });

// Name each tool the way Claude Code does, so one set of rules serves every CLI.
const CLAUDE_NAME: Record<string, string> = {
  read: 'Read', write: 'Write', edit: 'Edit', bash: 'Bash',
  'web-search': 'WebSearch', 'web-fetch': 'WebFetch', spawn: 'Agent',
};

// A hook check call is always a PreToolUse, so a payload without an event name still counts.
function withEvent(dialect: string, payload: unknown): unknown {
  const p = asRaw(payload);
  if (dialect === 'antigravity') return p.hookEventName ? p : { ...p, hookEventName: 'PreToolUse' };
  if (p.hook_event_name) return p;
  return { ...p, hook_event_name: dialect === 'gemini' ? 'BeforeTool' : 'PreToolUse' };
}

// Claude Code payloads keep their own name (Task or Agent); other CLIs get the Claude name.
function claudeToolName(n: NormalizedHookInput): string {
  if (n.tool === 'spawn' && (n.rawTool === 'Task' || n.rawTool === 'Agent')) return n.rawTool;
  return CLAUDE_NAME[n.tool] ?? n.rawTool;
}

function toClaudeShape(n: NormalizedHookInput, fallbackCwd: string): Raw {
  const paths = Array.isArray(n.toolInput.paths) ? (n.toolInput.paths as string[]) : [];
  return {
    hook_event_name: 'PreToolUse',
    tool_name: claudeToolName(n),
    tool_use_id: n.toolUseId,
    tool_input: { ...n.toolInput },
    cwd: n.cwd || fallbackCwd,
    session_id: n.session,
    agent_id: n.agent,
    agent_type: n.agentType,
    paths,
  };
}

/**
 * `nativ hook check`: the PreToolUse hook entry point. Reads the CLI's JSON from stdin and prints the
 * hook decision in that CLI's format. It exits 0, or 2 on a Cursor or OpenCode deny (both read 2 as "block"). It fails
 * open: a broken payload, unreadable state or a bug here must never stop an agent's tool call. Only `block` mode
 * denies, and only on a real violation.
 */
export async function runHookCheck(targetDirArg?: string, options: HookCheckOptions = {}): Promise<void> {
  const write = options.output ?? ((text: string) => process.stdout.write(text));
  try {
    const raw = await readStdin(options.input ?? process.stdin);
    let parsed: unknown;
    try {
      parsed = raw.trim() ? JSON.parse(raw) : null;
    } catch {
      const reason = rawDenyReason(raw);
      if (reason) return failClosed(reason, write);
      process.stderr.write('nativ hook check: stdin was not JSON; allowing.\n');
      return;
    }
    const dialect = pickDialect(options.cli, parsed);
    const normalized = normalizeHookInput(dialect, withEvent(dialect, parsed));
    if (!normalized || normalized.event === 'post-tool') return;
    const fallbackCwd = targetDirArg ? path.resolve(targetDirArg) : process.env.CLAUDE_PROJECT_DIR || process.cwd();
    const shaped = toClaudeShape(normalized, fallbackCwd);
    const answer = grantDenial(shaped, dialect, fallbackCwd, options)
      ?? await decide(shaped, dialect, fallbackCwd, options);
    const line = formatHookAnswer(dialect, answer);
    if (line) write(line);
    const code = hookExitCode(dialect, answer);
    if (code) {
      if (answer.kind === 'deny' || answer.kind === 'ask') process.stderr.write(`${answer.reason}\n`);
      process.exitCode = code;
    }
  } catch (err) {
    process.stderr.write(`nativ hook check: ${err instanceof Error ? err.message : String(err)}; allowing.\n`);
  }
}

/**
 * The payload's dialect. A Cursor payload is Cursor's whatever --cli says, because Cursor also runs
 * the Claude hooks in .claude/settings.json (installed with --cli claude) and sends them its own shape.
 */
export function pickDialect(cli: string | undefined, payload: unknown): HookDialect {
  if (isCursorPayload(payload)) return 'cursor';
  return cli && isDialect(cli) ? cli : detectDialect(payload);
}

const COMPOUND_REFUSAL = 'A PM-only nativ command must run on its own, not chained with other commands; the PM should run it alone.';

const UNMANAGED_REFUSAL =
  'This folder is not a nativ project yet (new, moved or copied). Run nativ init first.';

// A PM-only verb gets a grant for the PM and a denial for every other caller. Fails closed.
function grantDenial(
  payload: Raw,
  dialect: Parameters<typeof callerOf>[2],
  fallbackCwd: string,
  options: HookCheckOptions,
): HookAnswer | null {
  const command = asRaw(payload.tool_input).command;
  if (payload.tool_name !== 'Bash' && payload.tool_name !== 'PowerShell') return null;
  const hit = typeof command === 'string' ? pmVerbOf(command) : null;
  if (!hit && typeof command === 'string' && pmVerbInCompound(command)) return deny(COMPOUND_REFUSAL);
  if (!hit) return null;
  const caller = callerOf(payload, options.env ?? process.env, dialect);
  const loc = resolveState(rootOf(payload, fallbackCwd));
  if (loc.mode === 'unmanaged') return deny(UNMANAGED_REFUSAL);
  const dir = statePath(loc, 'grants');
  let cause = '';
  const keyProvider = options.grantKey ?? (() => {
    const found = lookupGrantKey(options.grantKeyDeps);
    if ('cause' in found) cause = found.cause;
    return 'key' in found ? found.key : null;
  });
  const file = mintGrant({
    ...hit, dir, caller, keyProvider, sessionId: String(payload.session_id ?? ''),
  });
  if (file) return null;
  return deny(cause ? `${REFUSAL} ${cause}.` : REFUSAL);
}

// Every rule in order: stop flag, web, secret read, helper model, then file scope.
async function decide(
  payload: Raw,
  dialect: HookDialect,
  fallbackCwd: string,
  options: HookCheckOptions,
): Promise<HookAnswer> {
  const verdict = runStaticStage(payload, dialect, options);
  if (verdict?.kind === 'deny' || verdict?.kind === 'ask') return verdict;
  const outside = outsideProjectAnswer(payload, fallbackCwd);
  if (outside) return outside;
  const rest = await decideRest(payload, dialect, fallbackCwd, options);
  // A static allow only stands when no later rule has something to say.
  if (rest.kind === 'allow' && verdict?.kind === 'allow') return verdict;
  return rest;
}

// Walks up from a folder; returns the first folder where the test holds.
function findUp(start: string, test: (dir: string) => boolean): string | null {
  let dir = path.resolve(start);
  for (;;) {
    if (test(dir)) return dir;
    const parent = path.dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

// A project id sits in the repository's git config; reading the file avoids spawning git.
function gitConfigHasId(gitDir: string): boolean {
  try {
    return /projectId/i.test(fs.readFileSync(path.join(gitDir, 'config'), 'utf8'));
  } catch {
    return false;
  }
}

/** False only when the folder has no in-tree state and no git project id. Cheap: no spawns. */
function isNativProject(cwd: string): boolean {
  const names = [LEGACY_DIRS.state, LEGACY_DIRS.settings];
  if (findUp(cwd, (d) => names.some((n) => fs.existsSync(path.join(d, n))))) return true;
  const repo = findUp(cwd, (d) => fs.existsSync(path.join(d, '.git')));
  if (!repo) return false;
  const gitPath = path.join(repo, '.git');
  if (!fs.statSync(gitPath).isDirectory()) return true; // a linked worktree: take the full path
  return gitConfigHasId(gitPath);
}

/**
 * Outside a nativ project the hook says nothing, without touching the disk. The credential-store
 * command denial still applies; the other rules need project state, which is absent there.
 */
function outsideProjectAnswer(payload: Raw, fallbackCwd: string): HookAnswer | null {
  const cwd = typeof payload.cwd === 'string' && payload.cwd ? payload.cwd : fallbackCwd;
  if (isNativProject(cwd)) return null;
  const reason = secretReason(payload, fallbackCwd) ?? secretFileReason(payload, cwd) ?? homeReason(payload, cwd);
  return reason ? deny(reason) : { kind: 'allow' };
}

/** Outside a project: .env, key files and local settings are denied by path, for reads and writes. */
function secretFileReason(payload: Raw, cwd: string): string | null {
  const input = asRaw(payload.tool_input);
  const direct = PATH_FIELDS.map((k) => input[k]).filter((v): v is string => typeof v === 'string');
  for (const target of [...direct, ...readTargets(input)]) {
    const parts = path.resolve(cwd, target).split(path.sep).slice(-2);
    if (isSecretPath(parts.join('/')) || isSecretPath(parts[parts.length - 1])) {
      return `${target} holds credentials. Agents never read or write secret files; ask the user.`;
    }
  }
  return null;
}

const PATH_FIELDS = ['file_path', 'notebook_path', 'path'];

/** Outside a project: other projects' state in the home is judged by string prefix only. */
function homeReason(payload: Raw, cwd: string): string | null {
  const home = resolveStateHome();
  const input = asRaw(payload.tool_input);
  if (typeof input.command === 'string') return homeShellWriteReason(input.command, home);
  const direct = PATH_FIELDS.map((k) => input[k]).filter((v): v is string => typeof v === 'string');
  const isRead = isReadTool(String(payload.tool_name));
  for (const target of [...direct, ...readTargets(input)]) {
    const hit = homeStateHit(path.resolve(cwd, target), home);
    if (hit && (hit.secret || !isRead)) return `${target} is nativ state of a project; agents never touch it.`;
  }
  return null;
}

// A throw in the static stage denies; every other stage keeps failing open.
function runStaticStage(
  payload: Raw,
  dialect: HookDialect,
  options: HookCheckOptions,
): StaticVerdict | null {
  try {
    return (options.staticStage ?? staticGuard)(payload, dialect);
  } catch (err) {
    const why = err instanceof Error ? err.message : String(err);
    process.exitCode = 2;
    process.stderr.write(`nativ hook check: static guard failed (${why}); denying.\n`);
    return { kind: 'deny', reason: 'The nativ static guard failed, so the call is denied.' };
  }
}

function failClosed(reason: string, write: (text: string) => void): void {
  process.exitCode = 2;
  process.stderr.write(`nativ hook check: ${reason}\n`);
  write(JSON.stringify(formatDenyJson(reason)));
}

const formatDenyJson = (reason: string): object => ({
  hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: reason },
});

async function decideRest(
  payload: Raw,
  dialect: HookDialect,
  fallbackCwd: string,
  options: HookCheckOptions,
): Promise<HookAnswer> {
  const early = stopReason(payload, fallbackCwd) ?? webReason(payload, fallbackCwd)
    ?? secretReason(payload, fallbackCwd) ?? readSecretReason(payload, fallbackCwd, options)
    ?? stateShellReason(payload, fallbackCwd, options);
  if (early) return deny(early);
  const delegation = delegationDenial(payload, fallbackCwd, options);
  if (delegation) return deny(delegation);
  // Read tools only face the secret check; they never reach the write scope rules.
  if (isReadTool(String(payload.tool_name))) return { kind: 'allow' };
  const helper = await helperAnswer(payload, fallbackCwd, options);
  if (helper) return helper;
  const shellEdit = shellEditAnswer(payload, fallbackCwd, options);
  if (shellEdit) return shellEdit;
  const scope = await scopeAnswer(payload, fallbackCwd, options);
  const rewrite = scope.kind === 'allow' ? modelRewrite(payload, dialect, fallbackCwd, options) : null;
  emitSpawnEvent(rewrite?.kind === 'rewrite' ? { ...payload, tool_input: rewrite.input } : payload, fallbackCwd);
  return rewrite ?? scope;
}

/**
 * Claude Code takes a hook's changed input, so a nativ role spawned without a model or effort runs on the
 * ones its role is set to, instead of inheriting the main session's. Other CLIs, a named model or effort
 * and enforcement off are left alone.
 */
function modelRewrite(
  payload: Raw,
  dialect: HookDialect,
  fallbackCwd: string,
  options: HookCheckOptions,
): HookAnswer | null {
  if (dialect !== 'claude' || (payload.tool_name !== 'Agent' && payload.tool_name !== 'Task')) return null;
  const input = asRaw(payload.tool_input);
  const root = rootOf(payload, fallbackCwd);
  if ((options.mode ?? loadEnforcementMode(root)) === 'off') return null;
  const alias = named(input.model) ? null : agentModelAlias(spawnModelAt(root, {
    toolInput: input,
    modelOf: (task) => resolveWorkerModel(root, task),
    roleModelOf: (role) => resolveRole(root, role as SettingsRole).model,
  }));
  const effort = named(input.effort) ? NO_EFFORT : effortOutcome(root, input, options);
  if (!alias && !effort.effort) {
    return effort.skipped ? { kind: 'context', text: effort.skipped, event: 'pre-tool' } : null;
  }
  const changes: Raw = {};
  if (alias) changes.model = alias;
  if (effort.effort) changes.effort = effort.effort;
  return { kind: 'rewrite', input: { ...input, ...changes }, reason: rewriteReason(alias, effort) };
}

const NO_EFFORT: EffortOutcome = { effort: null, skipped: null };

const named = (v: unknown): boolean => typeof v === 'string' && v.trim() !== '';

/** The role's effort for a spawn, or none when the version does not take the field. */
function effortOutcome(root: string, input: Raw, options: HookCheckOptions): EffortOutcome {
  const role = spawnEffortRoleAt(root, input);
  if (!role) return NO_EFFORT;
  const effort: Effort | null = roleEffort(resolveRole(root, role));
  return roleEffortOutcome(effort, options.claudeVersion ?? readClaudeVersion);
}

function rewriteReason(alias: string | null, effort: EffortOutcome): string {
  const runs = [alias ? `on ${alias}` : null, effort.effort ? `with ${effort.effort} effort` : null];
  const what = [alias ? 'model' : null, effort.effort ? 'effort' : null].filter(Boolean).join(' and ');
  const head = `nativ runs this agent ${runs.filter(Boolean).join(' ')}, the ${what} set for its role.`;
  return effort.skipped ? `${head} ${effort.skipped}` : head;
}

// A spawn must name its task by id; free-form briefs are refused.
function delegationDenial(payload: Raw, fallbackCwd: string, options: HookCheckOptions): string | null {
  if (payload.tool_name !== 'Agent' && payload.tool_name !== 'Task') return null;
  const root = rootOf(payload, fallbackCwd);
  const env = options.env ?? process.env;
  return delegationReasonAt(root, {
    toolInput: asRaw(payload.tool_input),
    agentId: env.NATIV_AGENT_ID,
    modelOf: (task) => resolveWorkerModel(root, task),
  });
}

// Codex patches may touch several files; each path goes through the scope check.
async function scopeAnswer(payload: Raw, fallbackCwd: string, options: HookCheckOptions): Promise<HookAnswer> {
  const paths = payload.paths as string[];
  const targets: Array<string | undefined> = paths.length > 1 ? paths : [undefined];
  let warning: HookAnswer = { kind: 'allow' };
  for (const target of targets) {
    const input = target ? { ...asRaw(payload.tool_input), file_path: target } : payload.tool_input;
    const answer = await scopeOne({ ...payload, tool_input: input }, fallbackCwd, options);
    if (answer.kind === 'deny') return answer;
    if (answer.kind === 'ask') warning = answer;
    if (answer.kind === 'context' && warning.kind !== 'ask') warning = answer;
  }
  return warning;
}

async function scopeOne(payload: Raw, fallbackCwd: string, options: HookCheckOptions): Promise<HookAnswer> {
  const { output, result } = evaluateHookPayload(payload, { mode: options.mode, role: options.role, fallbackCwd });
  const open = result && result.decision !== 'allow' && result.rule && result.relPath;
  if (result && result.rule && result.relPath && open && fs.existsSync(resolveState(result.root).stateDir)) {
    const mode = result.mode === 'block' ? 'block' : 'warn';
    const tool = String(payload.tool_name ?? 'unknown');
    await recordRoleViolation(result.root, {
      rule: result.rule, mode, tool, path: result.relPath, taskIds: result.taskIds,
    });
    emitViolationEvent(result.root, payload, { rule: result.rule, mode, tool, path: result.relPath });
  }
  return answerFromOutput(output);
}

// Turns the Claude-shaped enforcement output into a shared answer.
function answerFromOutput(output: object | null): HookAnswer {
  const out = asRaw(asRaw(output).hookSpecificOutput);
  const reason = String(out.permissionDecisionReason ?? '');
  if (out.permissionDecision === 'deny') return deny(reason);
  if (out.permissionDecision === 'ask') return { kind: 'ask', reason };
  if (typeof out.additionalContext === 'string') {
    return { kind: 'context', text: out.additionalContext, event: 'pre-tool' };
  }
  return { kind: 'allow' };
}

function rootOf(payload: Raw, fallbackCwd: string): string {
  const cwd = typeof payload.cwd === 'string' && payload.cwd ? payload.cwd : fallbackCwd;
  return resolveProjectRoot(cwd);
}

/** The stop flag's deny text while the owner's flag is fresh, else null. */
function stopReason(p: Raw, fallbackCwd: string): string | null {
  if (typeof p.tool_name !== 'string') return null;
  const cwd = typeof p.cwd === 'string' && p.cwd ? p.cwd : fallbackCwd;
  const root = resolveProjectRoot(cwd);
  const input = asRaw(p.tool_input);
  const written = typeof input.file_path === 'string' ? path.resolve(cwd, input.file_path) : null;
  const worktreeTask = worktreeTaskId(root, cwd) ?? (written ? worktreeTaskFromPath(written, root) : null);
  const laneTasks = worktreeTask ? [worktreeTask] : loadInProgressTasks(root).map((t) => t.id);
  const flag = stopDenies(root, p.tool_name, laneTasks);
  return flag ? denyMessage(flag, laneTasks[0]) : null;
}

/** A leaking web call is denied in every mode. The query is never logged. */
function webReason(p: Raw, fallbackCwd: string): string | null {
  const tool = p.tool_name;
  if (tool !== 'WebSearch' && tool !== 'WebFetch') return null;
  const root = rootOf(p, fallbackCwd);
  const verdict = checkWebCall(root, tool, p.tool_input);
  if (verdict.allow) return null;
  if (fs.existsSync(resolveState(root).stateDir)) {
    emitViolationEvent(root, p, { rule: 'web_leak', mode: 'deny', tool, path: verdict.check });
  }
  return verdict.message;
}

/** A read, search or list of a state credential is denied for every role, mode and CLI. */
function readSecretReason(p: Raw, fallbackCwd: string, options: HookCheckOptions): string | null {
  const tool = String(p.tool_name);
  if (!isReadTool(tool)) return null;
  const cwd = typeof p.cwd === 'string' && p.cwd ? p.cwd : fallbackCwd;
  for (const filePath of readTargets(asRaw(p.tool_input))) {
    const hit = checkStateSecretAccess({ filePath, toolName: tool, cwd, role: options.role, mode: options.mode });
    if (!hit) continue;
    if (fs.existsSync(resolveState(hit.root).stateDir)) {
      emitViolationEvent(hit.root, p, { rule: 'secret_path', mode: 'deny', tool, path: hit.relPath ?? 'state-secret' });
    }
    return hit.reason ?? 'nativ credential state is never read by agents.';
  }
  return null;
}

/** A shell command that writes into the state folder is denied for every role while enforcement is on. */
function stateShellReason(p: Raw, fallbackCwd: string, options: HookCheckOptions): string | null {
  if (p.tool_name !== 'Bash' && p.tool_name !== 'PowerShell') return null;
  const command = asRaw(p.tool_input).command;
  if (typeof command !== 'string') return null;
  const root = rootOf(p, fallbackCwd);
  if ((options.mode ?? loadEnforcementMode(root)) === 'off') return null;
  return stateShellWriteReason(command, root);
}

/** A shell command that reads the secret store is denied for every role and mode. */
function secretReason(p: Raw, fallbackCwd: string): string | null {
  const tool = p.tool_name;
  if (tool !== 'Bash' && tool !== 'PowerShell') return null;
  const command = asRaw(p.tool_input).command;
  if (typeof command !== 'string') return null;
  const reason = credentialReadReason(command);
  if (!reason) return null;
  const root = rootOf(p, fallbackCwd);
  if (fs.existsSync(resolveState(root).stateDir)) {
    emitViolationEvent(root, p, { rule: 'credential_read', mode: 'deny', tool, path: 'credential-store' });
  }
  return reason;
}

// Asks git whether a path is tracked; file contents are never read.
function trackedIn(cwd: string): (p: string) => boolean {
  return (p) => {
    const r = spawnSync('git', ['ls-files', '--error-unmatch', '--', p], { cwd, stdio: 'ignore' });
    return r.status === 0;
  };
}

/** A worker's shell write into source files: flagged in warn mode, denied in block mode. */
function shellEditAnswer(p: Raw, fallbackCwd: string, options: HookCheckOptions): HookAnswer | null {
  const tool = p.tool_name;
  if (tool !== 'Bash' && tool !== 'PowerShell') return null;
  const command = asRaw(p.tool_input).command;
  if (typeof command !== 'string') return null;
  const agentType = typeof p.agent_type === 'string' ? p.agent_type : '';
  if (!isWorkerRole(options.role ?? (agentType || process.env[ROLE_ENV]))) return null;
  const root = rootOf(p, fallbackCwd);
  const mode = options.mode ?? loadEnforcementMode(root);
  if (mode === 'off') return null;
  const cwd = typeof p.cwd === 'string' && p.cwd ? p.cwd : fallbackCwd;
  const reason = shellEditReason(command, trackedIn(cwd));
  if (!reason) return null;
  if (mode === 'block') return deny(reason);
  return { kind: 'context', text: `${reason} (warning only; enforcement is in warn mode)`, event: 'pre-tool' };
}

/** A worker's helper on another model: recorded in warn mode, denied in block mode. */
async function helperAnswer(
  p: Raw,
  fallbackCwd: string,
  options: HookCheckOptions,
): Promise<HookAnswer | null> {
  if (p.tool_name !== 'Agent' && p.tool_name !== 'Task') return null;
  const root = rootOf(p, fallbackCwd);
  const mode = options.mode ?? loadEnforcementMode(root);
  if (mode === 'off') return null;
  const agentType = String(p.agent_type ?? '');
  const message = helperModelMessage({ root, agentType, toolInput: asRaw(p.tool_input) });
  if (!message) return null;
  await recordHelperViolation(root, p, mode);
  return mode === 'block' ? deny(message) : null;
}

export interface HookStatus {
  ok: true;
  root: string;
  mode: EnforcementMode;
  role: string;
  activeTasks: Array<{ id: string; targetFiles: string[]; unlocked: boolean }>;
}

/** `nativ hook status`: what the hook would enforce right now. Read-only. */
export function getHookStatus(targetDirArg?: string): HookStatus {
  const root = resolveProjectRoot(targetDirArg);
  const activeTasks: HookStatus['activeTasks'] = [];
  try {
    const plan = parseJsonLoose<{
      milestones?: Array<{ tasks?: Array<{ id?: string; status?: string; targetFiles?: string[] }> }>;
    }>(fs.readFileSync(statePath(resolveState(root), 'plan'), 'utf8'));
    for (const milestone of plan.milestones ?? []) {
      for (const task of milestone.tasks ?? []) {
        if (task.status === 'in_progress' && typeof task.id === 'string') {
          const unlocked = isTaskUnlocked(root, task.id);
          activeTasks.push({ id: task.id, targetFiles: task.targetFiles ?? [], unlocked });
        }
      }
    }
  } catch {
    // No plan: nothing is in progress.
  }
  const role = (process.env[ROLE_ENV] ?? '').toLowerCase() || 'worker';
  return { ok: true, root, mode: loadEnforcementMode(root), role, activeTasks };
}

export function runHookStatus(targetDirArg?: string, options: { json?: boolean } = {}): HookStatus {
  const status = getHookStatus(targetDirArg);
  if (options.json) {
    console.log(JSON.stringify(status, null, 2));
    return status;
  }
  const modeColor = status.mode === 'block' ? pc.red : status.mode === 'warn' ? pc.yellow : pc.dim;
  console.log(pc.bold('\nnativ role enforcement'));
  console.log(`  Mode:   ${modeColor(status.mode)}`);
  console.log(`  Role:   ${status.role}${status.role === ARCHITECT_ROLE ? pc.dim(' (may edit .ai/ contracts)') : ''}`);
  if (!status.activeTasks.length) {
    console.log(pc.dim('  No task is in progress: only contract and secret paths are protected.\n'));
  } else {
    for (const task of status.activeTasks) {
      console.log(`  Task:   ${pc.cyan(task.id)}${task.unlocked ? pc.yellow('  [unlocked]') : ''}`);
      console.log(pc.dim(`          ${task.targetFiles.join(', ') || 'no target files'}`));
    }
    console.log('');
  }
  return status;
}

/** The JSON on stdin for a hook that may or may not get one; undefined when absent or broken. */
export async function readHookPayload(): Promise<unknown> {
  if (process.stdin.isTTY) return undefined;
  const wait = new Promise<string>((resolve) => setTimeout(() => resolve(''), 1000).unref());
  const raw = await Promise.race([readStdin(process.stdin), wait]);
  try {
    return raw.trim() ? JSON.parse(raw) : undefined;
  } catch {
    return undefined;
  }
}
