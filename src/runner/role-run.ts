import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { detectLimit } from './limit.js';
import { agentEnv } from './agent-env.js';

import { resolveRole } from '../modules/settings/index.js';
import { readAnswers } from '../modules/plan/index.js';
import { resolveAssetDir } from '../modules/state/index.js';

export type HeadlessRole = 'verifier' | 'architect' | 'documenter' | 'pm';

export interface RoleSpawnResult { stdout: string; stderr: string; code: number | null }
export type RoleSpawn = (
  command: string, args: string[], cwd: string, role?: HeadlessRole,
) => Promise<RoleSpawnResult>;

export interface RoleRunInput {
  role: HeadlessRole;
  cwd: string;
  prompt: string;
  model?: string;
  provider?: string;
  command?: string;
  effort?: string | null;
}

export type RoleRunResult =
  | { status: 'done'; text: string }
  | { status: 'failed'; text: string; error: string; config?: true }
  | { status: 'limited'; resumeAt: number | null };

const READ_ONLY: HeadlessRole[] = ['verifier', 'architect', 'pm'];
const FALLBACK_BODY = (role: string) => `You are the nativ ${role}. Follow the task prompt exactly.`;
const FRONTMATTER = /^---\r?\n[\s\S]*?\r?\n---\r?\n?/;

// The project's own copy wins, then the guide nativ ships: a plugin install writes no .claude/agents.
function agentFiles(cwd: string, role: HeadlessRole): string[] {
  const name = `${role}.md`;
  const shipped = path.join(resolveAssetDir(import.meta.url, 'templates'), 'claude-agents', name);
  return [path.join(cwd, '.claude', 'agents', name), shipped];
}

/** The agent file body (frontmatter removed) is the appended system prompt. */
export function roleSystemPrompt(cwd: string, role: HeadlessRole): string {
  for (const file of agentFiles(cwd, role)) {
    if (!fs.existsSync(file)) continue;
    const body = fs.readFileSync(file, 'utf8').replace(FRONTMATTER, '').trim();
    if (body) return body;
  }
  return FALLBACK_BODY(role);
}

/** Read-only roles may read and run commands, never edit. */
export function readOnlySettings(): object {
  return {
    permissions: {
      allow: ['Read', 'Grep', 'Glob', 'Bash'],
      deny: ['Edit', 'Write', 'MultiEdit', 'NotebookEdit'],
    },
  };
}

function writeSettings(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nativ-role-'));
  const file = path.join(dir, 'settings.json');
  fs.writeFileSync(file, JSON.stringify(readOnlySettings()));
  return file;
}

interface StreamResult { text: string; isError: boolean; status: number | null }

function parseStream(stdout: string): StreamResult {
  let found: StreamResult = { text: '', isError: false, status: null };
  for (const line of stdout.split(/\r?\n/)) {
    if (!line.startsWith('{')) continue;
    try {
      const event = JSON.parse(line);
      if (event.type !== 'result') continue;
      found = {
        text: String(event.result ?? ''),
        isError: event.is_error === true,
        status: typeof event.api_error_status === 'number' ? event.api_error_status : null,
      };
    } catch {
      continue;
    }
  }
  return found;
}

/** The child environment with the run's role set, so the hook knows who is running. */
export function roleEnv(base: NodeJS.ProcessEnv, role?: HeadlessRole): NodeJS.ProcessEnv {
  const env = agentEnv(base);
  if (role) env.NATIV_ROLE = role;
  return env;
}

export const defaultSpawn: RoleSpawn = (command, args, cwd, role) =>
  new Promise((resolve, reject) => {
    const env = roleEnv(process.env, role);
    const child = spawn(command, args, { cwd, env, shell: process.platform === 'win32' });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d) => { stdout += d; });
    child.stderr.on('data', (d) => { stderr += d; });
    child.on('error', reject);
    child.on('close', (code) => resolve({ stdout, stderr, code }));
  });

/** The message when this provider cannot run the role, else null. One rule for every caller. */
export function unsupportedProvider(role: HeadlessRole, provider?: string): string | null {
  if (!provider || provider === 'claude-cli') return null;
  return `roles.${role}.provider is "${provider}", but only claude-cli can run the `
    + 'milestone check today. Set it to claude-cli in the role settings.';
}

/** The effort set for this role in the settings, read at run start; null when none. */
export function roleRunEffort(root: string, role: HeadlessRole): string | null {
  return resolveRole(root, role).effort;
}

/** Runs one headless role. A usage limit comes back as `limited`, not as a failure. */
export async function runRole(
  input: RoleRunInput,
  spawnFn: RoleSpawn = defaultSpawn,
  now: () => number = Date.now,
): Promise<RoleRunResult> {
  const unsupported = unsupportedProvider(input.role, input.provider);
  if (unsupported) return { status: 'failed', text: '', error: unsupported, config: true };
  const args = ['-p', '--output-format', 'stream-json', '--verbose'];
  if (input.model) args.push('--model', input.model);
  if (input.effort) args.push('--effort', input.effort);
  args.push('--append-system-prompt', roleSystemPrompt(input.cwd, input.role));
  if (READ_ONLY.includes(input.role)) args.push('--settings', writeSettings());
  args.push(input.prompt);
  const run = await spawnFn(input.command ?? 'claude', args, input.cwd, input.role);
  const parsed = parseStream(run.stdout);
  const limit = detectLimit(
    {
      resultIsError: parsed.isError,
      apiErrorStatus: parsed.status,
      text: parsed.isError ? parsed.text : '',
      stderr: run.stderr,
    },
    now(),
  );
  if (limit.limited) return { status: 'limited', resumeAt: limit.resumeAt };
  if (run.code !== 0 || parsed.isError) {
    const error = run.stderr.trim() || parsed.text || `exit code ${run.code}`;
    return { status: 'failed', text: parsed.text, error };
  }
  return { status: 'done', text: parsed.text };
}

export interface QuestionPacketInput {
  question: string;
  task: { id: string; title: string };
  slices: string[];
  lessons: string[];
  answers: { question: string; answer: string }[];
}

/** The prompt a PM run gets for a worker's question. */
export function buildQuestionPacket(input: QuestionPacketInput): string {
  const past = input.answers.map((a) => `- Q: ${a.question}\n  A: ${a.answer}`);
  const reply = ['Reply through the nativ task answer command for', input.task.id].join(' ');
  return [
    `A worker on task ${input.task.id} (${input.task.title}) asks:`,
    input.question,
    '',
    'Task contract slices:', ...input.slices,
    '', 'Lessons:', ...input.lessons.map((l) => `- ${l}`),
    '', 'Past answers for this task:', ...past,
    '',
    `${reply}. If you cannot answer, escalate the task and stop.`,
  ].join('\n');
}

export interface QuestionPmInput extends Omit<QuestionPacketInput, 'question' | 'answers'> {
  root: string;
  pending: { id: string; question: string };
  model?: string;
}

/** Runs the PM on one question; 'escalated' means the task keeps waiting. */
export async function runQuestionPm(
  input: QuestionPmInput,
  run: (r: RoleRunInput) => Promise<RoleRunResult> = (r) => runRole(r),
): Promise<'done' | 'escalated'> {
  const prompt = buildQuestionPacket({
    ...input, question: input.pending.question, answers: readAnswers(input.root, input.task.id),
  });
  const effort = roleRunEffort(input.root, 'pm');
  const result = await run({ role: 'pm', cwd: input.root, prompt, model: input.model, effort });
  return result.status === 'done' ? 'done' : 'escalated';
}
