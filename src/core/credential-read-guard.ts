// Classifies shell commands that would read the OS credential store or nativ API keys.
const REASON = "Reading the system credential store or nativ's API keys is reserved for nativ.";
const because = (rule: string): string => `${REASON} Rule matched: ${rule}.`;

const KEY_VAR = 'NATIV_[A-Z0-9_]*API_KEY';
const KEY_RE = new RegExp(KEY_VAR, 'i');

// Checked against the whole command, quoted text included.
const STORE_PATTERNS: RegExp[] = [
  /\bcmdkey(\.exe)?\s+\/list\b/,
  /\bpasswordvault\b/,
  /\bget-storedcredential\b/,
  /\bcredentialmanager\b/,
  /\bcredreadw?\b/,
  /\bsecurity(\s+-\S+)*\s+(find-generic-password|find-internet-password|dump-keychain)\b/,
  /\bsecret-tool\s+(lookup|search)\b/,
  /\bcmdkey(\.exe)?\s+\/(add|generic|delete)\b/,
  /\bcredwritew?\b/,
  /\bcreddeletew?\b/,
  /\b(new|set|remove)-storedcredential\b/,
  /\bsecret-tool\s+(store|clear)\b/,
  /\b(add|delete)-(generic|internet)-password\b/,
  /\/proc\/\S*environ/,
];

// Checked against the command with data-only quoted text removed.
const ACTIVE_PATTERNS: RegExp[] = [
  new RegExp(String.raw`\$env:${KEY_VAR}`, 'i'),
  new RegExp(String.raw`\$\{env:${KEY_VAR}`, 'i'),
  new RegExp(String.raw`process\.env(\.|\[\s*['"])${KEY_VAR}`, 'i'),
  new RegExp(String.raw`\b(get-childitem|gci|ls|dir|get-item|gi|get-content|gc|type|cat)\b`
    + String.raw`[^;|&]*\benv:[^;|&]*${KEY_VAR}`, 'i'),
  new RegExp(String.raw`\b(environ|getenv|getenvironmentvariable)\b[^;|&]{0,80}${KEY_VAR}`, 'i'),
  /getenvironmentvariables\s*\(/i,
  // One-liners that print the whole environment.
  /\(\s*process\.env\s*[,)]/i,
  /\.\.\.\s*process\.env\b/i,
  /\(\s*os\.environ\s*[,)]/i,
  /\bos\.environ\s*\)/i,
  /\bos\.environ\.(items|keys|values|copy)\s*\(/i,
  /(\s-\w*[pe]\w*|--print|--eval)\s+['"]?process\.env['"]?\s*($|[;&|)'"])/i,
  /\bin\s+process\.env\b/i,
  /[=:]\s*process\.env\s*[;,)}]/i,
  new RegExp(String.raw`\b(declare|typeset)\s+-[a-z]+\s+${KEY_VAR}`, 'i'),
  new RegExp(String.raw`\$\{?${KEY_VAR}|%${KEY_VAR}%`, 'i'),
  /\bENV\.(to_h|to_a|each|inspect)\b/i,
];

// Bare env dumps list every variable, including the keys.
const ENV_BIN = '([^\\s;&|]*[\\\\/])?(env|printenv)(\\.exe)?(\\s+(-0|--null))*';
const PS_DRIVE = '(get-childitem|gci|dir|ls|get-item|gi)(\\s+-(literal)?path)?\\s+env:(\\\\|\\*)?';
const SHELL_DUMPS = 'set|export(\\s+-p)?|(declare|typeset)\\s+-[px]+|compgen\\s+-e';
const DUMP_CMDS = `${ENV_BIN}|${SHELL_DUMPS}|${PS_DRIVE}`;
const WORD_RUNNERS = 'eval|exec|command|builtin|xargs|time|nohup|then|do|else|elif|if|while|until';
const WRAPPERS = '(sudo|wsl(\\.exe)?)(\\s+-[a-z-]+(\\s+[a-z][\\w.-]*)?)*';
const RUNNERS = `(^|[\\s;&|(\`{])(${WORD_RUNNERS})\\s+|(^|\\s)${WRAPPERS}\\s+`;
const ASSIGNS = '(^|\\s)\\w+=\\S*\\s+';
const DUMP_START = `(^|[;&|(\`{]\\s*|\\s(-[a-z]*c|-command|/c)\\s+|${RUNNERS}|${ASSIGNS})`;
const ENV_DUMP = new RegExp(`${DUMP_START}(${DUMP_CMDS})\\s*($|[;&|)>\`}])`);

// Words that read code from stdin when given no script.
const RUN_WORDS = 'bash|sh|zsh|dash|ksh|fish|powershell|pwsh|cmd|node|nodejs|python[\\d.]*|py|perl'
  + '|ruby|php|deno|bun|iex|invoke-expression|wsl';
const BARE_TAIL = '(\\.exe)?(\\s+(-s|-))?\\s*';
const INTERP = `([^\\s;&|]*[\\\\/])?(${RUN_WORDS})${BARE_TAIL}`;
const PIPE_TO_INTERP = new RegExp(`\\|\\s*${INTERP}($|[;&|)<>])`, 'i');
const FEEDS_INTERP = new RegExp(`(^|[;&|(]\\s*)${INTERP}$`, 'i');
const DATA_WORDS = 'node|nodejs|python[\\d.]*|py|perl|ruby|php|deno|bun';
const DATA_INTERP = new RegExp(`(^|[\\s;&|(/\\\\])(${DATA_WORDS})(\\.exe)?(\\s+(-s|-))?$`, 'i');
const MARKER =/<<(-?)[ \t]*(["']?)(\\?)(\w+)\2/y;
// Where a heredoc body is plain data: a file write, a commit or issue message, nativ.
const CAT_FILE = /^\s*cat\b[^|]*>/;
// A write into a process substitution runs its code, so it is never a data sink.
const PROC_SUBST = />\s*>?\(/;
const TEE_FILE = /^\s*tee\b(\s+-\w+)*\s+[^-\s|]/;
const GIT_FILE = /^\s*git\s+(commit|tag)\b.*\s(-F|--file[=\s])\s*-(\s|$)/;
const GH_FILE = /^\s*gh\s.*(--body-file|-F)[\s=]+-(\s|$)/;
const GIT_SUBST = /^\s*git\s+(commit|tag)\b.*\s(-\w*m|--message)[\s=]*"\$\(\s*cat\s*$/;
const GH_SUBST = /^\s*gh\s.*\s(-t|-b|-m|--title|--body|--message)[\s=]*"\$\(\s*cat\s*$/;

function isSink(before: string, rest: string, inQuote: boolean): boolean {
  if (inQuote) return GIT_SUBST.test(before) || GH_SUBST.test(before);
  const line = `${before}${rest}`;
  if (line.includes('|') || PROC_SUBST.test(line)) return false;
  const sinks = [CAT_FILE, TEE_FILE, GIT_FILE, GH_FILE, NATIV_CMD];
  return sinks.some((p) => p.test(line));
}
const PAYLOAD_WORD = '(^|[\\s;&|(])(printenv|env|export|declare|typeset|set|compgen)(?=\\s|$)';
const PAYLOAD = new RegExp(`${PAYLOAD_WORD}|${KEY_VAR}`, 'i');
// Double quotes still run command substitution and expand a key variable.
const EXPANDS = new RegExp(String.raw`\$\(|\x60|\$\{?(env:)?${KEY_VAR}`, 'i');

const PRINTER = /(^|[\s(`/\\])(echo|printenv|printf|cat|write-output|write-host)(\.exe)?(?=\s|$)/;
const SECRET_FILE = /(^|[\s/\\=])\.env(\.(?!example\b)[\w.-]+)?(?=$|[\s;|&)>])|\.pem\b|\.key\b|\.local\.json\b/;
const SEARCH_ALL = /(^|\s)(rg|grep\s+(\S+\s+)*-\w*r\w*|grep\s+--recursive)\s.*\s(\.|\.\/|\.\.|~|\/)(\s|$)/;

function closingIndex(text: string, open: number): number {
  const quote = text[open];
  let i = open + 1;
  while (i < text.length && text[i] !== quote) {
    i += quote === '"' && text[i] === '\\' ? 2 : 1;
  }
  return Math.min(i, text.length);
}

// Quoted text is code unless it sits where plain data goes.
const NATIV_CMD = /^\s*(\S*[\\/])?nativ(\.cmd|\.exe)?\s/i;
const GIT_MSG = /^\s*git\s+(commit|tag)\b.*\s(-\w*m|--message)[\s=]*$/i;
const GH_MSG = /^\s*gh\s.*\s(-t|-b|-m|--title|--body|--message)[\s=]*$/i;
const GREP_PATTERN = /^\s*(\S*[\\/])?(grep|egrep|fgrep|rg)(\.exe)?(\s+-\S+)*\s+(-e\s+)?$/i;

function keepQuoted(quote: string, body: string, before: string): boolean {
  if (quote === '"' && EXPANDS.test(body)) return true;
  if (GREP_PATTERN.test(before)) return KEY_RE.test(body);
  return !NATIV_CMD.test(before) && !GIT_MSG.test(before) && !GH_MSG.test(before);
}

// A quoted path with spaces stays one word for the later checks.
function joinPath(body: string): string {
  const isPath = /^[^;&|`$()]*[\\/][^;&|`$()]*$/.test(body);
  return isPath ? body.replace(/ /g, '\u0001') : body;
}

// Empties quoted text that is only data (a message, a search pattern).
function stripDataQuotes(command: string, keepAll: boolean): string {
  const text = command.replace(/\r?\n/g, ';');
  let out = '';
  let cmdStart = 0;
  let i = 0;
  while (i < text.length) {
    const c = text[i];
    if (c === '\\' && (text[i + 1] === '"' || text[i + 1] === "'")) {
      out += c + text[i + 1];
      i += 2;
    } else if (c === ';' || c === '&' || c === '|') {
      out += c;
      cmdStart = out.length;
      i += 1;
    } else if (c === '"' || c === "'") {
      const end = closingIndex(text, i);
      const body = text.slice(i + 1, end);
      const keep = keepAll || keepQuoted(c, body, out.slice(cmdStart));
      out += keep ? c + joinPath(body) + c : c + c;
      i = end + 1;
    } else {
      out += c;
      i += 1;
    }
  }
  return out;
}

interface Heredoc {
  before: string;
  rest: string;
  lineEnd: number;
  bodyEnd: number;
  closed: boolean;
  quoted: boolean;
  sink: boolean;
  target: string | null;
}

// More heredocs than this and the whole command is judged as one text.
const MAX_HEREDOCS = 16;

// The file a sink line writes to, from a redirect or tee.
function writtenFile(line: string): string | null {
  const redirect = />>?\s*["']?([^\s"'<>;&|]+)/.exec(line);
  const tee = /^\s*tee\b(\s+-\w+)*\s+["']?([^\s"'<>;&|-][^\s"'<>;&|]*)/.exec(line);
  return redirect?.[1] ?? tee?.[2] ?? null;
}

// Index where the closing delimiter line ends, or -1 when it never closes.
function closeLineEnd(text: string, from: number, delim: string, dash: boolean): number {
  let start = from;
  while (start <= text.length) {
    const found = text.indexOf('\n', start);
    const end = found < 0 ? text.length : found;
    const line = text.slice(start, end).replace(/\r$/, '');
    if ((dash ? line.replace(/^\t+/, '') : line) === delim) return end;
    start = end + 1;
  }
  return -1;
}

function readMarker(text: string, at: number, cmdStart: number, inQuote: boolean): Heredoc | null {
  MARKER.lastIndex = at;
  const m = MARKER.exec(text);
  if (!m) return null;
  const before = text.slice(cmdStart, at);
  const found = text.indexOf('\n', at);
  const lineEnd = found < 0 ? text.length : found;
  const rest = text.slice(at + m[0].length, lineEnd);
  if (inQuote && !isSink(before, rest, true)) return null;
  const bodyEnd = closeLineEnd(text, lineEnd + 1, m[4], m[1] === '-');
  const sink = !inQuote ? isSink(before, rest, false) : true;
  const target = writtenFile(before + rest);
  return {
    before,
    rest,
    lineEnd,
    bodyEnd,
    closed: bodyEnd >= 0,
    quoted: m[2] + m[3] !== '',
    sink,
    target,
  };
}

// Real heredoc markers: outside quotes, comments and arithmetic (one quoted commit form).
function findHeredocs(text: string): Heredoc[] {
  const docs: Heredoc[] = [];
  let quote = '';
  let arith = 0;
  let cmdStart = 0;
  let i = 0;
  while (i < text.length && docs.length <= MAX_HEREDOCS) {
    const c = text[i];
    if (c === '\\') {
      i += quote === "'" ? 1 : 2;
    } else if (c === '<' && text.startsWith('<<', i) && quote !== "'" && arith === 0) {
      const doc = text[i + 2] === '<' ? null : readMarker(text, i, cmdStart, quote === '"');
      if (doc) docs.push(doc);
      i = doc ? (doc.closed ? doc.bodyEnd : text.length) : i + (text[i + 2] === '<' ? 3 : 2);
    } else if (quote) {
      if (c === quote) quote = '';
      i += 1;
    } else if (c === '"' || c === "'") {
      quote = c;
      i += 1;
    } else if (c === '#' && (i === 0 || /[\s;&|(]/.test(text[i - 1]))) {
      const nl = text.indexOf('\n', i);
      i = nl < 0 ? text.length : nl;
    } else if (text.startsWith('$((', i)) {
      arith += 1;
      i += 3;
    } else if (arith > 0 && text.startsWith('))', i)) {
      arith -= 1;
      i += 2;
    } else {
      if (c === ';' || c === '&' || c === '|' || c === '\n') cmdStart = i + 1;
      i += 1;
    }
  }
  return docs;
}

interface Stdin {
  text: string;
  isCode: boolean;
  expands: boolean;
  // False when only a non-shell interpreter reads the heredoc, so shell words are plain text.
  shellWords: boolean;
}

function lastLine(text: string): string {
  return text.slice(text.lastIndexOf('\n') + 1);
}

// The file is run later in this command, by name or by a glob that matches it.
function runsLater(command: string, target: string): boolean {
  const name = (target.split(/[\\/]/).pop() ?? target).toLowerCase();
  const flat = command.replace(QUOTE_CHARS, '').toLowerCase();
  if (flat.split(name).length > 2) return true;
  const words = flat.split(/[\s;&|()<>`]+/);
  return words.some((w) => /[*?]/.test(w) && globToRegExp(w).test(name));
}

function globToRegExp(glob: string): RegExp {
  const body = glob.split('').map((c) => {
    if (c === '*') return '.*';
    if (c === '?') return '.';
    return c.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  }).join('');
  return new RegExp(`^${body}$`, 'i');
}

// A closed heredoc to a data sink is data, unless the command runs the file it writes.
function isCut(command: string, doc: Heredoc): boolean {
  if (!doc.closed || !doc.sink) return false;
  if (doc.target === null) return true;
  return !runsLater(command, doc.target) && !hiddenPath(doc.target);
}

// Words that run a file, a folder of files, or code read from stdin.
const FILE_RUNNER = new RegExp(`^(${RUN_WORDS}|source|\\.|run-parts)(\\.exe)?$`, 'i');
// Args a shell would expand or glob: a variable, a substitution, a pattern, a tilde.
const UNREADABLE_ARG = /[$`*?[\]{}%~]/;
// Words before the command word that do not change what runs.
const LEADING_WORD = /^(\w+=|-\S*|sudo|wsl(\.exe)?|env|exec|command|builtin|time|nohup|xargs)$/i;
const SEGMENT_END = /[;&|()\n`]+/;
const QUOTE_CHARS = /[\\'"]/g;

function cleanPath(path: string): string {
  const trimmed = path.replace(/^(\.\/)+/, '').replace(/\/+$/, '');
  return trimmed === '' ? '.' : trimmed;
}

// The arg names one of the written files, or a folder that holds one.
function namesWritten(arg: string, targets: string[]): boolean {
  const folder = cleanPath(arg);
  return targets.some((target) => {
    const file = cleanPath(target);
    const dir = file.includes('/') ? file.slice(0, file.lastIndexOf('/')) : '.';
    return folder === '.' || file === folder || dir === folder || dir.startsWith(`${folder}/`);
  });
}

function runsUnreadable(segment: string, targets: string[]): boolean {
  const words = segment.trim().split(/\s+/);
  const at = words.findIndex((word) => !LEADING_WORD.test(word));
  if (at < 0) return false;
  const runner = words[at];
  if (!FILE_RUNNER.test(runner) && !/[\\/]/.test(runner)) return false;
  return words.slice(at + 1).some((arg) => UNREADABLE_ARG.test(arg) || namesWritten(arg, targets));
}

// Text outside the bodies runs a file or folder whose name cannot be read plainly.
function runsUnreadableFile(outside: string, targets: string[]): boolean {
  const plain = outside.replace(QUOTE_CHARS, '');
  return plain.split(SEGMENT_END).some((segment) => runsUnreadable(segment, targets));
}

// A plain note: letters, digits, dots, dashes and folders, ending .md or .txt; no dot folder.
const NAME = /[\w-]+(\.[\w-]+)*/.source;
const NOTE_PATH = `(\\.{1,2}\\/)*(${NAME}\\/)*${NAME}\\.(md|txt)`;
const NOTE_ONLY = new RegExp(`^${NOTE_PATH}$`, 'i');
const NOTE_WRITE = new RegExp(`^(?:cat\\s*>>?\\s*|tee(?:\\s+-a)?\\s+)(${NOTE_PATH})$`, 'i');
// Plain steps that run no file: echo, printf, folders, listings, git add, commit, status, log, push.
const WORD = /[\w.,:@+=/-]+/.source;
const PATH_WORD = /[\w.][\w./-]*/.source;
const FLAG = /--oneline|--short|-s|-u|-n\s+\d+/.source;
const QUOTED_MSG = /"[\w .,:!'@%+=/-]*"/.source;
const PLAIN_RUN = new RegExp([
  `^(echo|printf)(\\s+${WORD})*$`,
  `^(mkdir|cd|ls|wc|true)(\\s+${WORD})*$`,
  `^git\\s+add((\\s+(-A|--all|-u))|(\\s+${PATH_WORD}))*$`,
  `^git\\s+commit(\\s+(-a|-am|-m\\s+${QUOTED_MSG}|-am\\s+${QUOTED_MSG}))+$`,
  `^git\\s+(status|log)(\\s+(${FLAG}))*$`,
  `^git\\s+push(\\s+(${FLAG}))*\\s+[\\w][\\w-]*((\\s+(${FLAG}))|(\\s+${PATH_WORD}))*$`,
].join('|'), 'i');
const MARKERS = /<<-?\s*(["']?)\\?\w+\1/g;
const RUN_BREAK = /&&|;|\n/;

// A file under a dot folder, such as .git/hooks, runs later through git, so its body is never data.
function hiddenPath(target: string): boolean {
  return target.split(/[\\/]/).some((part) => part.startsWith('.') && part !== '.' && part !== '..');
}

// Several heredocs pass only when each is a closed, quoted note and every other run is a plain step.
function isNotesOnly(command: string, docs: Heredoc[]): boolean {
  if (docs.length > MAX_HEREDOCS) return false;
  const notes = docs.every((doc) => doc.closed && doc.quoted && doc.target !== null
    && NOTE_ONLY.test(doc.target));
  if (!notes) return false;
  const runs = withoutBodies(command, docs).replace(MARKERS, '').split(RUN_BREAK)
    .map((run) => run.trim())
    .filter((run) => run !== '');
  const writes = runs.filter((run) => NOTE_WRITE.test(run));
  return writes.length === docs.length && runs.every((run) => NOTE_WRITE.test(run) || PLAIN_RUN.test(run));
}

// Bodies are cut only when no run in this command can reach the file they write.
function cutBodies(command: string, docs: Heredoc[]): Heredoc[] {
  // Several heredocs reach here only as plain notes, checked by isNotesOnly in credentialReadReason.
  if (docs.length > 1) return docs;
  const targets = docs.flatMap((doc) => (doc.target === null ? [] : [doc.target]));
  const outside = withoutBodies(command, docs.filter((doc) => doc.closed));
  if (runsUnreadableFile(outside, targets)) return [];
  return docs.filter((doc) => isCut(command, doc));
}

function withoutBodies(command: string, cut: Heredoc[]): string {
  let out = '';
  let from = 0;
  for (const doc of cut) {
    out += command.slice(from, doc.lineEnd);
    from = doc.bodyEnd;
  }
  return out + command.slice(from);
}

// Stdin is code only for an interpreter with no script; other heredoc bodies are data.
function readStdin(command: string, docs: Heredoc[]): Stdin {
  const cut = cutBodies(command, docs);
  const text = withoutBodies(command, cut);
  let isCode = PIPE_TO_INTERP.test(text.replace(/['"]/g, ''));
  let shellWords = isCode;
  for (const doc of docs) {
    const feeds = FEEDS_INTERP.test(doc.before.trimEnd())
      || PIPE_TO_INTERP.test(doc.rest.replace(/['"]/g, ''));
    isCode = isCode || feeds;
    const dataOnly = feeds && DATA_INTERP.test(doc.before.trimEnd());
    shellWords = shellWords || (feeds && !dataOnly);
  }
  const expands = cut.some((doc) => !doc.quoted && EXPANDS.test(command.slice(doc.lineEnd, doc.bodyEnd)));
  const here = text.indexOf('<<<');
  if (here >= 0 && FEEDS_INTERP.test(lastLine(text.slice(0, here)).trimEnd())) {
    isCode = true;
    shellWords = true;
  }
  return { text, isCode, expands, shellWords };
}

// Names the matched word in a refusal; a key variable is named by its kind, never its value.
function dumpWordMatch(plain: string): string | null {
  const hit = PAYLOAD.exec(plain);
  if (!hit) return null;
  return hit[2] ? `environment dump word ${hit[2]}` : 'a nativ key variable name';
}

function normalize(command: string): string {
  return command
    .replace(/[`'"^]/g, (c) => (c === '`' ? c : ''))
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

// One simple command that names a key variable and prints it or searches a secret file.
function readsKey(simple: string): boolean {
  if (!KEY_RE.test(simple)) return false;
  return PRINTER.test(simple) || SECRET_FILE.test(simple) || SEARCH_ALL.test(simple);
}

// Names the variable and the ways out; no credentials sentence, since none applies here.
const HOME_REASON = 'NATIV_HOME may not be set in an agent shell. If this is only text in a note, '
  + 'write it without the `=`, or use the nativ MCP tools or a file tool, where no shell is involved.';

// An agent shell may not point nativ at another state folder.
const HOME_ASSIGN = /NATIV_HOME\b["']?\s*[=,]/i;
const HOME_PARAM_ASSIGN = /\$\{\s*NATIV_HOME\s*:?=/i;
const SETTERS = 'export|setx?|set-item|new-item|setenvironmentvariable|env|declare|typeset';
const HOME_SETTER = new RegExp(`\\b(${SETTERS})\\b[^;|&]*NATIV_HOME\\b`, 'i');
const HOME_DRIVE = /\benv:\\?NATIV_HOME\b[^;|&]*=/i;

function setsStateHome(command: string): boolean {
  const flat = command.replace(/\s+/g, ' ');
  const bare = flat.replace(/[`'"^]/g, '');
  const tests = [HOME_ASSIGN, HOME_PARAM_ASSIGN, HOME_SETTER, HOME_DRIVE];
  return [flat, bare].some((t) => tests.some((re) => re.test(t)));
}

// Local settings and key files are never read or copied by an agent shell.
const READERS = '(cat|type|get-content|gc|more|less|head|tail|cp|copy|copy-item|mv|move|move-item|sed|awk'
  + '|grep|egrep|rg|select-string|sls|base64|xxd|od|strings|openssl|curl|scp|tar|zip|findstr|certutil'
  + '|readfile\\w*|get-item|gi|iex|source)';
const READER_RE = new RegExp(`(^|[\\s(\`/\\\\.])${READERS}(\\.exe)?(?=[\\s(]|$)`, 'i');
const STATE_SECRET_FILE = /\.local\.json\b|\.pem\b|\.key\b/i;
const REDIRECT_IN = /<\s*\S*(\.local\.json|\.pem|\.key)\b/i;

function readsStateSecret(simple: string): boolean {
  if (!STATE_SECRET_FILE.test(simple)) return false;
  return READER_RE.test(simple) || REDIRECT_IN.test(simple);
}

export function credentialReadReason(command: string): string | null {
  const raw = command.replace(/\s+/g, ' ').trim();
  if (setsStateHome(command)) return HOME_REASON;
  if (raw.split(/[;&|]+/).some(readsStateSecret)) return because('local settings or key file read');
  const full = normalize(command);
  if (STORE_PATTERNS.some((p) => p.test(full) || p.test(raw))) {
    return because('credential store command');
  }
  const heredocs = findHeredocs(command);
  if (heredocs.length > 1 && !isNotesOnly(command, heredocs)) {
    return because('several heredocs, not all plain notes');
  }
  const stdin = readStdin(command, heredocs);
  if (stdin.expands) return because('key or command substitution in an expanding heredoc');
  const piped = stdin.isCode;
  const view = stripDataQuotes(stdin.text, piped).replace(/\s+/g, ' ').trim();
  const plain = normalize(view);
  if (ACTIVE_PATTERNS.some((p) => p.test(plain) || p.test(view))) {
    return because('key variable or environment dump');
  }
  if (ENV_DUMP.test(plain)) return because('environment dump command');
  if (piped && stdin.shellWords) {
    const named = dumpWordMatch(plain);
    if (named) return because(`${named} in code run by a shell`);
  }
  if (piped && KEY_RE.test(plain)) {
    return because('a nativ key variable name in code run by an interpreter');
  }
  if (plain.split(/[;&|]+/).some(readsKey)) return because('key name printed or searched');
  return null;
}
