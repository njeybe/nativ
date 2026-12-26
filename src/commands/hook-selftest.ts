// `nativ hook selftest`: feed each hook a sample payload in one CLI's dialect and report what it did.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { LEGACY_DIRS, legacyRelPath, resolveCliEntry, runSync } from '../modules/state/index.js';
import { planStore } from '../modules/plan/index.js';

export const SELFTEST_CLIS = ['claude', 'gemini', 'codex', 'antigravity', 'cursor', 'opencode'] as const;
type HookDialect = (typeof SELFTEST_CLIS)[number];

export type SelftestOutcome = 'allow' | 'deny' | 'record';

export interface SelftestResult {
  hook: string;
  expected: SelftestOutcome;
  actual: SelftestOutcome | 'none' | 'error';
  ok: boolean;
  detail?: string;
}

const PROTECTED = legacyRelPath('dbSchema');
const ALLOWED = 'src/a.ts';

type Build = (dir: string, file: string) => Record<string, unknown>;

const BUILDERS: Record<HookDialect, Build> = {
  claude: (cwd, file) => ({
    hook_event_name: 'PreToolUse', session_id: 's1', tool_name: 'Write', tool_input: { file_path: file }, cwd,
  }),
  gemini: (cwd, file) => ({
    hook_event_name: 'BeforeTool', session_id: 's1', tool_name: 'write_file', tool_input: { file_path: file }, cwd,
  }),
  codex: (cwd, file) => ({
    hook_event_name: 'PreToolUse', session_id: 's1', tool_name: 'apply_patch',
    tool_input: { command: `*** Begin Patch\n*** Update File: ${file}\n` }, cwd,
  }),
  antigravity: (cwd, file) => ({
    hookEventName: 'PreToolUse', conversationId: 'c1', cwd,
    toolCall: { name: 'write_to_file', args: { TargetFile: file } },
  }),
  cursor: (cwd, file) => ({
    hook_event_name: 'preToolUse', conversation_id: 'c1', generation_id: 'g1', cursor_version: '3.1',
    workspace_roots: [cwd], cwd, tool_name: 'Write', tool_input: { file_path: path.join(cwd, file) },
  }),
  opencode: (cwd, file) => ({
    hook_event_name: 'tool.execute.before', sessionID: 's1', callID: 'k1', directory: cwd,
    tool: 'write', args: { filePath: file },
  }),
};

const POST_EVENTS: Record<string, string> = {
  PreToolUse: 'PostToolUse',
  BeforeTool: 'AfterTool',
  preToolUse: 'postToolUse',
  'tool.execute.before': 'tool.execute.after',
};

// Activity is recorded after a tool ran, so the record check sends the post-tool form.
function toPostTool(payload: Record<string, unknown>): Record<string, unknown> {
  const key = 'hookEventName' in payload ? 'hookEventName' : 'hook_event_name';
  return { ...payload, [key]: POST_EVENTS[String(payload[key])] };
}

function makeProject(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nativ-selftest-'));
  fs.mkdirSync(path.join(dir, LEGACY_DIRS.settings));
  fs.mkdirSync(path.join(dir, LEGACY_DIRS.state));
  const task = { id: 'task-1', status: 'in_progress', targetFiles: [ALLOWED] };
  const plan = { milestones: [{ id: 'm1', tasks: [task] }] };
  planStore.seedPlan(dir, JSON.stringify(plan));
  return dir;
}

function listFiles(dir: string): string[] {
  return fs.readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile())
    .map((e) => path.join(e.parentPath, e.name));
}

interface Run {
  status: number | null;
  stdout: string;
  stderr: string;
  error?: string;
}

function runHook(bin: string, args: string[], dir: string, payload: unknown, home: string): Run {
  const env: NodeJS.ProcessEnv = { ...process.env, NATIV_HOME: home, NATIV_PROVIDER_CHILD: '1' };
  delete env.NATIV_RUN_ID;
  const res = runSync(process.execPath, [bin, 'hook', ...args], {
    cwd: dir, input: JSON.stringify(payload), env, encoding: 'utf8', timeout: 20000,
  });
  return { status: res.status, stdout: res.stdout ?? '', stderr: res.stderr ?? '', error: res.error?.message };
}

function isDeny(run: Run): boolean {
  if (run.status === 2) return true;
  return /"(?:permissionDecision|decision|permission)"\s*:\s*"deny"/.test(run.stdout);
}

function result(
  hook: string,
  expected: SelftestOutcome,
  actual: SelftestResult['actual'],
  detail?: string,
): SelftestResult {
  return { hook, expected, actual, ok: expected === actual, ...(detail ? { detail } : {}) };
}

function checkResult(label: string, expected: 'allow' | 'deny', run: Run): SelftestResult {
  if (run.error) return result(label, expected, 'error', run.error);
  const actual = isDeny(run) ? 'deny' : 'allow';
  const detail = actual === expected ? undefined : (run.stderr || run.stdout).trim().slice(0, 200);
  return result(label, expected, actual, detail);
}

function eventResult(run: Run, recorded: boolean): SelftestResult {
  if (run.error) return result('event record', 'record', 'error', run.error);
  if (recorded) return result('event record', 'record', 'record');
  return result('event record', 'record', 'none', 'no activity file written');
}

const DEFAULT_BIN = resolveCliEntry(import.meta.url);

/** Runs every hook against `bin` (the CLI entry; default is this install) in a throwaway project. */
export function runHookSelftest(cli: HookDialect, bin = DEFAULT_BIN): SelftestResult[] {
  const build = BUILDERS[cli];
  const dir = makeProject();
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'nativ-selftest-home-'));
  try {
    const base = ['--cli', cli, dir];
    const deny = runHook(bin, ['check', ...base], dir, build(dir, PROTECTED), home);
    const allow = runHook(bin, ['check', ...base], dir, build(dir, ALLOWED), home);
    const before = new Set(listFiles(dir));
    const event = runHook(bin, ['event', ...base], dir, toPostTool(build(dir, ALLOWED)), home);
    const recorded = listFiles(dir).some((f) => !before.has(f));
    return [
      checkResult('check deny', 'deny', deny),
      checkResult('check allow', 'allow', allow),
      eventResult(event, recorded),
    ];
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
    fs.rmSync(home, { recursive: true, force: true });
  }
}

export function runSelftestCommand(options: { cli?: string; bin?: string; json?: boolean }): void {
  const cli = options.cli as HookDialect | undefined;
  if (!cli || !SELFTEST_CLIS.includes(cli)) {
    throw new Error(`hook selftest needs --cli <${SELFTEST_CLIS.join('|')}>`);
  }
  const bin = options.bin ? path.resolve(options.bin) : undefined;
  if (bin && !fs.existsSync(bin)) throw new Error(`hook selftest: --bin ${bin} does not exist`);
  const results = runHookSelftest(cli, bin);
  if (options.json) {
    console.log(JSON.stringify({ cli, results }, null, 2));
  } else {
    for (const r of results) {
      const mark = r.ok ? 'ok  ' : 'FAIL';
      const want = r.ok ? '' : ` (expected ${r.expected})`;
      const why = r.detail ? ` - ${r.detail}` : '';
      console.log(`${mark} ${cli} ${r.hook}: ${r.actual}${want}${why}`);
    }
  }
  if (results.some((r) => !r.ok)) process.exitCode = 1;
}
