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
const TEE_FILE = /^\s*tee\b(\s+-\w+)*\s+[^-\s|]/;
const GIT_FILE = /^\s*git\s+(commit|tag)\b.*\s(-F|--file[=\s])\s*-(\s|$)/;
const GH_FILE = /^\s*gh\s.*(--body-file|-F)[\s=]+-(\s|$)/;
const GIT_SUBST = /^\s*git\s+(commit|tag)\b.*\s(-\w*m|--message)[\s=]*"\$\(\s*cat\s*$/;
const GH_SUBST = /^\s*gh\s.*\s(-t|-b|-m|--title|--body|--message)[\s=]*"\$\(\s*cat\s*$/;

function isSink(before: string, rest: string, inQuote: boolean): boolean {
  if (inQuote) return GIT_SUBST.test(before) || GH_SUBST.test(before);
  const line = `${before}${rest}`;
  if (line.includes('|')) return false;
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
  return { before, rest, lineEnd, bodyEnd, closed: bodyEnd >= 0, quoted: m[2] + m[3] !== '', sink };
}

// Real heredoc markers: outside quotes, comments and arithmetic (one quoted commit form).
function findHeredocs(text: string): Heredoc[] {
  const docs: Heredoc[] = [];
  let quote = '';
  let arith = 0;
  let cmdStart = 0;
  let i = 0;
  while (i < text.length && docs.length < 2) {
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

// Stdin is code only for an interpreter with no script; other heredoc bodies are data.
function readStdin(command: string): Stdin {
  let text = command;
  let isCode = PIPE_TO_INTERP.test(command.replace(/['"]/g, ''));
  let expands = false;
  let shellWords = isCode;
  const docs = findHeredocs(command);
  for (const doc of docs) {
    const feeds = FEEDS_INTERP.test(doc.before.trimEnd())
      || PIPE_TO_INTERP.test(doc.rest.replace(/['"]/g, ''));
    isCode = isCode || feeds;
    const dataOnly = feeds && DATA_INTERP.test(doc.before.trimEnd());
    shellWords = shellWords || (feeds && !dataOnly);
  }
  // Only a lone, closed heredoc feeding a known data sink is cut out.
  if (docs.length === 1 && docs[0].closed && docs[0].sink) {
    const doc = docs[0];
    const body = command.slice(doc.lineEnd, doc.bodyEnd);
    expands = !doc.quoted && EXPANDS.test(body);
    text = command.slice(0, doc.lineEnd) + command.slice(doc.bodyEnd);
  }
  const here = command.indexOf('<<<');
  if (here >= 0 && FEEDS_INTERP.test(lastLine(command.slice(0, here)).trimEnd())) {
    isCode = true;
    shellWords = true;
  }
  return { text, isCode, expands, shellWords };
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
const setReason = (name: string): string => `${name} may not be set in an agent shell. `
  + 'If this is only text in a note, write it without the `=`, or use the nativ MCP tools '
  + 'or a file tool, where no shell is involved.';

// An agent shell may not set these: NATIV_HOME moves the state folder, and the two overrides
// switch off the owner-only checks.
const GUARDED_VARS = ['NATIV_HOME', 'NATIV_HEADLESS_OVERRIDE', 'NATIV_CI_OVERRIDE'];
const SETTERS = 'export|setx?|set-item|new-item|setenvironmentvariable|env|declare|typeset';

// The ways a shell sets one named variable: an assignment, a default, a setter word, a drive write.
function setterPatterns(name: string): RegExp[] {
  return [
    new RegExp(`${name}\\b["']?\\s*[=,]`, 'i'),
    new RegExp(`\\$\\{\\s*${name}\\s*:?=`, 'i'),
    new RegExp(`\\b(${SETTERS})\\b[^;|&]*${name}\\b`, 'i'),
    new RegExp(`\\benv:\\\\?${name}\\b[^;|&]*=`, 'i'),
  ];
}
const SETTER_RULES = GUARDED_VARS.map((name) => ({ name, patterns: setterPatterns(name) }));

// The guarded variable that the command sets, or null.
function setGuardedVar(command: string): string | null {
  const flat = command.replace(/\s+/g, ' ');
  const bare = flat.replace(/[`'"^]/g, '');
  const texts = [flat, bare];
  const matches = (re: RegExp): boolean => texts.some((t) => re.test(t));
  const rule = SETTER_RULES.find(({ patterns }) => patterns.some(matches));
  return rule?.name ?? null;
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
  const guarded = setGuardedVar(command);
  if (guarded) return setReason(guarded);
  if (raw.split(/[;&|]+/).some(readsStateSecret)) return because('local settings or key file read');
  const full = normalize(command);
  if (STORE_PATTERNS.some((p) => p.test(full) || p.test(raw))) {
    return because('credential store command');
  }
  const stdin = readStdin(command);
  if (stdin.expands) return because('key or command substitution in an expanding heredoc');
  const piped = stdin.isCode;
  const view = stripDataQuotes(stdin.text, piped).replace(/\s+/g, ' ').trim();
  const plain = normalize(view);
  if (ACTIVE_PATTERNS.some((p) => p.test(plain) || p.test(view))) {
    return because('key variable or environment dump');
  }
  if (ENV_DUMP.test(plain)) return because('environment dump command');
  if (piped && stdin.shellWords && PAYLOAD.test(plain)) {
    return because('environment dump word or key name in code run by a shell');
  }
  if (piped && KEY_RE.test(plain)) return because('key name in code run by an interpreter');
  if (plain.split(/[;&|]+/).some(readsKey)) return because('key name printed or searched');
  return null;
}
