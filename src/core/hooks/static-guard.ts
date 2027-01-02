import {
  HUMAN_ONLY_COMMANDS, HUMAN_ONLY_OPTIONS, PM_ONLY_VERBS, callerOf, isSecretPath,
} from '../../modules/state/index.js';
import { isReadTool, readTargets, type HookDialect } from './dialect.js';

/** A pure verdict on one tool call; `null` means the static stage has no opinion. */
export type StaticVerdict =
  | { kind: 'deny'; reason: string }
  | { kind: 'ask'; reason: string }
  | { kind: 'allow' };

// Verbs only a person may run, on top of the shared human-only list.
export const EXTRA_HUMAN_COMMANDS = [
  'plan agree',
  'plan features',
  'plan modules',
  'release publish',
  'eval rate',
  'settings set',
  'models set',
  'learn retire',
  'profile prototype',
  'profile solo',
  'profile enterprise',
];
const EXTRA_HUMAN_OPTIONS = [
  { command: 'migrate', flag: '--remove-old' },
  { command: 'check rules', flag: '--accept' },
  { command: 'setup', flag: '--enforcement' },
];

const SHELL_TOOLS = new Set(['Bash', 'PowerShell']);
const OPERATORS = /[;&|<>`$(){}\n\r]/;
const OPERATOR_SPLIT = /[;&|<>`$(){}\n\r]+/;
// The allow side: kept narrow, because a cli.js can belong to any program.
const NATIV_BIN = /^(nativ|nativ\.mjs|nativ\.cmd|nativ\.js)$/i;
// The deny side also takes cli.js from any folder and a version tag, such as nativ@latest.
const NATIV_NAME = 'nativ(@\\S*|\\.mjs|\\.cmd|\\.js)?|cli\\.js';
const NATIV_DENY = new RegExp(`^(${NATIV_NAME})$`, 'i');

// Files whose edit changes what later commands do; the owner decides.
const ASK_PATHS = [/(^|[\\/])\.git[\\/]config$/, /(^|[\\/])\.git[\\/]hooks[\\/]/];

const denyReason = (what: string): string =>
  `${what} is reserved for a person; an agent may not run it.`;

// Where an agent can read a blocked verb's help; empty for option hits such as --remove-old.
function helpPointer(hit: string): string {
  if (hit.includes(' -')) return '';
  // nativ profile has no help page; the profile itself shows what is set.
  if (hit.startsWith('nativ profile ')) return ' To see the profile, run nativ profile.';
  const [group, ...rest] = hit.replace(/^nativ /, '').split(' ');
  if (rest.length === 0) return '';
  return ` To read its help, run nativ ${group} help ${rest.join(' ')}.`;
}

function words(segment: string): string[] {
  return segment
    .split(/\s+/)
    .map((w) => w.replace(/^['"]+|['"]+$/g, ''))
    .filter(Boolean);
}

const baseName = (w: string): string => w.split(/[\\/]/).pop() ?? w;

const namesNativ = (word: string): boolean => NATIV_DENY.test(baseName(word));

// Each word that names nativ starts a run; the run is the words after it.
function nativRuns(tokens: string[]): string[][] {
  return tokens.flatMap((t, i) => (namesNativ(t) ? [tokens.slice(i + 1)] : []));
}

// The first verb that any run hits, or null.
const firstHit = (runs: string[][], hitOf: (args: string[]) => string | null): string | null =>
  runs.map((args) => hitOf(args)).find(Boolean) ?? null;

// Verb words match without case: nativ profile also takes PROTOTYPE.
function startsWithWords(args: string[], verb: string): boolean {
  const want = verb.split(' ');
  const plain = args.filter((a) => !a.startsWith('-')).map((a) => a.toLowerCase());
  return want.every((w, i) => plain[i] === w);
}

// Help only prints usage: the verb words plus -h or --help and nothing else.
function isHelpCall(args: string[], verb: string): boolean {
  const flags = args.filter((a) => a.startsWith('-'));
  const plain = args.filter((a) => !a.startsWith('-')).map((a) => a.toLowerCase());
  const onlyHelp = flags.length > 0 && flags.every((a) => a === '-h' || a === '--help');
  return onlyHelp && plain.join(' ') === verb;
}

function humanOnlyHit(args: string[]): string | null {
  for (const verb of [...HUMAN_ONLY_COMMANDS, ...EXTRA_HUMAN_COMMANDS]) {
    if (isHelpCall(args, verb)) continue;
    if (startsWithWords(args, verb)) return `nativ ${verb}`;
  }
  for (const o of [...HUMAN_ONLY_OPTIONS, ...EXTRA_HUMAN_OPTIONS]) {
    const flagged = args.some((a) => a === o.flag || a.startsWith(`${o.flag}=`));
    if (flagged && startsWithWords(args, o.command)) return `nativ ${o.command} ${o.flag}`;
  }
  return null;
}

// The PM-only verb a call runs, or null. Only the project manager may run these.
function pmOnlyHit(args: string[]): string | null {
  const verb = PM_ONLY_VERBS.find((v) => startsWithWords(args, v) && !isHelpCall(args, v));
  return verb ? `nativ ${verb}` : null;
}

function isPmCaller(payload: Record<string, unknown>, dialect: HookDialect): boolean {
  return callerOf(payload, process.env, dialect) === 'pm';
}

function gitNativConfig(tokens: string[]): boolean {
  const at = tokens.findIndex((t) => baseName(t).toLowerCase().replace(/\.exe$/, '') === 'git');
  if (at < 0) return false;
  const rest = tokens.slice(at + 1);
  return rest.includes('config') && rest.some((t) => /^nativ\./i.test(t));
}

const TAG_PUSH_FLAGS = /^--(tags|follow-tags)(=|$)/;
const TAG_REF = /^\+?(refs\/tags\/|v\d)/;

function isTagArg(token: string): boolean {
  if (TAG_PUSH_FLAGS.test(token)) return true;
  return token.split(':').some((side) => TAG_REF.test(side));
}

// A push of a version tag publishes a release to npm, which only a person may do.
function gitTagPush(tokens: string[]): boolean {
  const at = tokens.findIndex((t) => baseName(t).toLowerCase().replace(/\.exe$/, '') === 'git');
  if (at < 0) return false;
  const rest = tokens.slice(at + 1);
  const push = rest.indexOf('push');
  if (push < 0) return false;
  return rest.slice(push + 1).some(isTagArg);
}

// Shell commands that print or copy a file; a secret path after one is a read.
const READ_VERBS = new Set([
  'cat', 'type', 'head', 'tail', 'less', 'more', 'get-content', 'gc', 'grep', 'egrep', 'fgrep',
  'rg', 'findstr', 'sls', 'select-string', 'cp', 'copy', 'copy-item', 'cpi',
]);
const SHELL_FLAGS = new Set(['-c', '-command', '-lc']);

interface Tok { text: string; quoted: boolean }

// Splits on operators and whitespace outside quotes, so quoted text stays one token.
function shellTokens(command: string): Tok[][] {
  const segments: Tok[][] = [[]];
  let token = '';
  let quote = '';
  let quoted = false;
  const flush = (): void => {
    if (token) segments[segments.length - 1].push({ text: token, quoted });
    token = '';
    quoted = false;
  };
  let escaped = false;
  for (const ch of command) {
    if (escaped) {
      escaped = false;
      token += ch === '"' || ch === '\\' ? ch : `\\${ch}`;
    } else if (quote === '"' && ch === '\\') escaped = true;
    else if (quote) {
      if (ch === quote) quote = '';
      else token += ch;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
      quoted = true;
    }
    else if (/\s/.test(ch) && !/[\n\r]/.test(ch)) flush();
    else if (ch === '<') flush(); // `cat < .env` still reads the file
    else if (OPERATORS.test(ch)) {
      if (ch === '>' && !quoted && /^\d+$/.test(token)) token = ''; // the 2 of `2>&1`
      flush();
      segments.push([]);
    } else token += ch;
  }
  flush();
  return segments;
}

const shellSegments = (command: string): string[][] =>
  shellTokens(command).map((seg) => seg.map((t) => t.text));

function isSecretArg(arg: string): boolean {
  const value = arg.includes('=') ? arg.slice(arg.indexOf('=') + 1) : arg;
  return [arg, value].some((a) => isSecretPath(a.replace(/\\/g, '/')));
}

function secretReadIn(tokens: string[]): string | null {
  const verbAt = tokens.findIndex((t) => READ_VERBS.has(baseName(t).toLowerCase().replace(/\.exe$/, '')));
  if (verbAt >= 0) {
    const hit = tokens.slice(verbAt + 1).find(isSecretArg);
    if (hit) return hit;
  }
  const nested = tokens.findIndex((t) => SHELL_FLAGS.has(t.toLowerCase()));
  const inner = nested >= 0 ? tokens[nested + 1] : undefined;
  return inner ? secretReadInCommand(inner) : null;
}

function secretReadInCommand(command: string): string | null {
  for (const tokens of shellSegments(command)) {
    const hit = secretReadIn(tokens);
    if (hit) return hit;
  }
  return null;
}

const secretReason = (target: string): string =>
  `${target} holds credentials. Agents never read secret files; ask the user.`;

// Programs that run their text arguments as commands; quoted text after them is checked.
const EXECUTORS = new Set([
  'bash', 'sh', 'zsh', 'dash', 'ksh', 'fish', 'csh', 'tcsh', 'eval', 'exec', 'env', 'xargs',
  'sudo', 'time', 'nohup', 'command', 'builtin', 'cmd', 'pwsh', 'powershell', 'iex', 'start',
  'invoke-expression', 'call', 'watch', 'timeout', 'nice', 'node', 'python', 'python3', 'perl',
  'ruby', 'php', 'busybox', 'script', 'su',
]);
const TEXT_FLAGS = new Set([
  '--title', '--description', '--notes', '--details', '--reason', '-m', '--message',
  '--accept', '-d',
]);
const TEXT_FLAG_EQ = /^--(title|description|notes|details|reason|message|accept)=/;
const SUBSHELL = /\$\(|`/;
const HEREDOC = /<<-?\s*(['"]?)([A-Za-z_][\w-]*)\1/;

const exeName = (w: string): string => baseName(w).toLowerCase().replace(/\.exe$/, '');

function runsText(texts: string[]): boolean {
  return texts.some((t) => EXECUTORS.has(exeName(t)) || namesNativ(t));
}

// Drops heredoc bodies fed to a program that does not execute them.
function stripHeredocs(command: string): string {
  const kept: string[] = [];
  let end = '';
  for (const line of command.split('\n')) {
    if (end) {
      if (line.trim() === end) end = '';
      continue;
    }
    kept.push(line);
    const m = HEREDOC.exec(line);
    const executes = runsText(words(line.split(OPERATOR_SPLIT).join(' ')));
    if (m && !executes) end = m[2];
  }
  return kept.join('\n');
}

// Quoted values after a text flag are prose, unless they hide a subshell.
function isTextValue(tokens: Tok[], i: number): boolean {
  const t = tokens[i];
  if (!t.quoted || SUBSHELL.test(t.text)) return false;
  return TEXT_FLAG_EQ.test(t.text) || (i > 0 && TEXT_FLAGS.has(tokens[i - 1].text));
}

function scanSegment(tokens: Tok[], pm: boolean, depth: number): string | null {
  const live = tokens.filter((_, i) => !isTextValue(tokens, i));
  const texts = live.map((t) => t.text);
  const executes = runsText(texts);
  for (const t of live) {
    const nested = t.quoted && (SUBSHELL.test(t.text) || executes);
    const hit = nested && depth < 8 ? scanCommand(t.text, pm, depth + 1) : null;
    if (hit) return hit;
  }
  // Quoted words count as arguments only when nativ itself is in the segment.
  const hasNativ = texts.some(namesNativ);
  const flat = live.flatMap((t) => (t.quoted && hasNativ ? words(t.text) : [t.text]));
  const runs = nativRuns(flat);
  const humanHit = firstHit(runs, humanOnlyHit);
  if (humanHit) return `${denyReason(humanHit)}${helpPointer(humanHit)}`;
  const pmHit = pm ? null : firstHit(runs, pmOnlyHit);
  if (pmHit) return `${pmHit} is reserved for the project manager; ask the PM to run it.`;
  if (gitNativConfig(texts)) return 'Changing nativ settings in git config is reserved for a person.';
  if (gitTagPush(texts)) {
    return 'Pushing a release tag publishes to npm; only a person does that, with nativ release publish.';
  }
  return null;
}

function scanCommand(command: string, pm: boolean, depth: number): string | null {
  for (const tokens of shellTokens(stripHeredocs(command))) {
    const hit = scanSegment(tokens, pm, depth);
    if (hit) return hit;
  }
  return null;
}

function denyForCommand(command: string, pm: boolean): string | null {
  const secret = secretReadInCommand(command);
  if (secret) return secretReason(secret);
  return scanCommand(command, pm, 0);
}

// One plain nativ call with no shell operators; anything compound gets no allow.
function isPlainNativCall(command: string): boolean {
  if (OPERATORS.test(command)) return false;
  const tokens = words(command);
  const first = baseName(tokens[0] ?? '');
  if (NATIV_BIN.test(first)) return true;
  return first.toLowerCase() === 'node' && NATIV_BIN.test(baseName(tokens[1] ?? ''));
}

function pathOf(input: Record<string, unknown>): string {
  const p = input.file_path ?? input.path;
  return typeof p === 'string' ? p : '';
}

/** Pure static stage: deny, ask or allow from the payload alone. No file reads. */
export function staticGuard(
  payload: Record<string, unknown>,
  dialect: HookDialect = 'claude',
): StaticVerdict | null {
  const tool = String(payload.tool_name ?? '');
  const raw = payload.tool_input;
  const input = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  if (SHELL_TOOLS.has(tool)) {
    const command = typeof input.command === 'string' ? input.command : '';
    const reason = denyForCommand(command, isPmCaller(payload, dialect));
    if (reason) return { kind: 'deny', reason };
    return isPlainNativCall(command) ? { kind: 'allow' } : null;
  }
  if (isReadTool(tool)) {
    const target = readTargets(input).find(isSecretArg);
    if (target) return { kind: 'deny', reason: secretReason(target) };
  }
  if (tool === 'Write' || tool === 'Edit' || tool === 'MultiEdit') {
    const target = pathOf(input);
    if (ASK_PATHS.some((re) => re.test(target))) {
      return { kind: 'ask', reason: 'This edit changes git settings or hooks; please confirm.' };
    }
  }
  return null;
}

// Raw payload text that could not be parsed: deny only if it mentions a denied verb.
const RAW_DENY = new RegExp(
  `(${NATIV_NAME})[^\\n]*\\b(${[...HUMAN_ONLY_COMMANDS, ...EXTRA_HUMAN_COMMANDS]
    .map((v) => v.replace(' ', '\\s+')).join('|')})\\b|--no-verify|--remove-old|--disconnect|--enforcement`,
  'i',
);

/** Fail-closed text check for a payload that is not valid JSON. */
export function rawDenyReason(raw: string): string | null {
  const accept = /\bnativ\b[^;&|\n]*\bcheck\s+rules\b[^;&|\n]*\s--accept\b/i;
  return RAW_DENY.test(raw) || accept.test(raw) ? denyReason('That command') : null;
}
