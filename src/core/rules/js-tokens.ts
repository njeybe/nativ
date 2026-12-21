// Splits JavaScript or TypeScript text into tokens. Comments and whitespace are dropped.
// Pure: text in, tokens out. No parser, so a broken file still reads.

export interface Token {
  kind: 'word' | 'string' | 'template' | 'number' | 'regex' | 'punct';
  /** The source text; for a string or template, the text inside the quotes. */
  text: string;
  /** Line number, from 1. */
  line: number;
  /** Column, from 0. */
  col: number;
}

const WORD = /#?[\p{L}\p{N}_$‌‍]+/uy;
const NUMBER = /\d[\w$]*(?:\.\d[\w$]*)?/y;
const FLAGS = /[a-z]*/y;
const REGEX_AFTER_PUNCT = new Set('(,=:[!&|?{;+-*%~^'.split(''));
const REGEX_AFTER_WORD = new Set([
  'return', 'typeof', 'case', 'in', 'of', 'delete', 'void', 'throw', 'new', 'else', 'do',
  'await', 'yield',
]);

const NEWLINE = 10;
const SLASH = 47;
const STAR = 42;
const BACKSLASH = 92;
const BACKTICK = 96;
const DOLLAR = 36;
const OPEN_BRACE = 123;

function isSpace(c: number): boolean {
  return c === 32 || c === 9 || c === 13 || c === 11 || c === 12 || c === 0xa0 || c === 0xfeff;
}

class Lexer {
  private readonly out: Token[] = [];
  private i = 0;
  private line = 1;
  private lineStart = 0;
  private prev: Token | undefined;
  private prev2: Token | undefined;
  // Starts of templates that failed, and whether a `*/` is missing from here to the end.
  private readonly failedTemplates = new Set<number>();
  private noCommentEnd = false;

  constructor(private readonly src: string) {}

  run(): Token[] {
    if (this.src.startsWith('#!')) this.skipLine();
    this.scan(false);
    return this.out;
  }

  private skipLine(): void {
    const end = this.src.indexOf('\n', this.i);
    this.i = end === -1 ? this.src.length : end;
  }

  private newline(at: number): void {
    this.line += 1;
    this.lineStart = at + 1;
  }

  private make(kind: Token['kind'], text: string, start: number): Token {
    return { kind, text, line: this.line, col: start - this.lineStart };
  }

  private push(token: Token): void {
    this.out.push(token);
    this.prev2 = this.prev;
    this.prev = token;
  }

  private punct(start: number): void {
    this.push(this.make('punct', this.src[start], start));
  }

  // Reads tokens. In a template expression it stops after the matching closing brace.
  private scan(inExpr: boolean): boolean {
    const src = this.src;
    let depth = 0;
    if (inExpr) {
      this.prev = undefined;
      this.prev2 = undefined;
    }
    while (this.i < src.length) {
      const c = src.charCodeAt(this.i);
      if (c === NEWLINE) {
        this.newline(this.i);
        this.i += 1;
      } else if (isSpace(c)) {
        this.i += 1;
      } else if (c === SLASH && this.comment()) {
        continue;
      } else if (inExpr && src[this.i] === '}' && depth === 0) {
        this.i += 1;
        return true;
      } else {
        if (src[this.i] === '{') depth += 1;
        if (src[this.i] === '}') depth -= 1;
        this.token(c);
      }
    }
    return !inExpr;
  }

  private comment(): boolean {
    const next = this.src.charCodeAt(this.i + 1);
    if (next === SLASH) {
      this.skipLine();
      return true;
    }
    if (next !== STAR) return false;
    if (this.noCommentEnd) return false;
    const end = this.src.indexOf('*/', this.i + 2);
    if (end === -1) {
      this.noCommentEnd = true;
      return false;
    }
    const stop = end + 2;
    for (let j = this.i; j < stop; j += 1) {
      if (this.src.charCodeAt(j) === NEWLINE) this.newline(j);
    }
    this.i = stop;
    return true;
  }

  private token(c: number): void {
    const start = this.i;
    const ch = this.src[start];
    if (ch === "'" || ch === '"') return this.quoted(ch);
    if (c === BACKTICK) return this.template();
    if (c === SLASH && this.regexAllowed() && this.regex()) return;
    if (c >= 48 && c <= 57) {
      this.sticky('number', NUMBER);
      return;
    }
    if (this.sticky('word', WORD)) return;
    this.i += 1;
    this.punct(start);
  }

  private sticky(kind: Token['kind'], re: RegExp): boolean {
    re.lastIndex = this.i;
    const match = re.exec(this.src);
    if (!match) return false;
    this.push(this.make(kind, match[0], this.i));
    this.i += match[0].length;
    return true;
  }

  // Finds the closing quote. Returns -1 when a newline comes first (no partner on the line).
  private closingQuote(quote: string, from: number): number {
    const src = this.src;
    let j = from;
    while (j < src.length) {
      const ch = src[j];
      if (ch === quote) return j;
      if (ch === '\n' || (ch === '\r' && src[j + 1] === '\n')) return -1;
      if (ch !== '\\') {
        j += 1;
        continue;
      }
      const skip = src[j + 1] === '\r' && src[j + 2] === '\n' ? 3 : 2;
      if (src[j + skip - 1] === '\n') this.newline(j + skip - 1);
      j += skip;
    }
    return -1;
  }

  // A quote with no partner on its line is a lone punct token; reading goes on after it.
  private quoted(quote: string): void {
    const start = this.i;
    const saved = { line: this.line, lineStart: this.lineStart };
    const token = this.make('string', '', start);
    const end = this.closingQuote(quote, start + 1);
    if (end === -1) {
      this.line = saved.line;
      this.lineStart = saved.lineStart;
      this.i = start + 1;
      this.punct(start);
      return;
    }
    token.text = this.src.slice(start + 1, end);
    this.push(token);
    this.i = end + 1;
  }

  // An unclosed template is one backtick punct; reading goes on right after it.
  private template(): void {
    const src = this.src;
    const start = this.i;
    if (this.failedTemplates.has(start)) {
      this.i = start + 1;
      this.punct(start);
      return;
    }
    const saved = { len: this.out.length, line: this.line, lineStart: this.lineStart };
    const before = [this.prev, this.prev2] as const;
    const token = this.make('template', '', start);
    let text = '';
    let chunk = start + 1;
    let j = start + 1;
    while (j < src.length) {
      const ch = src.charCodeAt(j);
      if (ch === BACKSLASH) {
        if (src.charCodeAt(j + 1) === NEWLINE) this.newline(j + 1);
        j += 2;
      } else if (ch === BACKTICK) {
        token.text = text + src.slice(chunk, j);
        this.out.splice(saved.len, 0, token);
        this.i = j + 1;
        this.prev = token;
        this.prev2 = before[0];
        return;
      } else if (ch === DOLLAR && src.charCodeAt(j + 1) === OPEN_BRACE) {
        text += `${src.slice(chunk, j)}\${}`;
        this.i = j + 2;
        if (!this.scan(true)) break;
        j = this.i;
        chunk = j;
      } else {
        if (ch === NEWLINE) this.newline(j);
        j += 1;
      }
    }
    this.failedTemplates.add(start);
    this.out.length = saved.len;
    this.line = saved.line;
    this.lineStart = saved.lineStart;
    this.prev = before[0];
    this.prev2 = before[1];
    this.i = start + 1;
    this.punct(start);
  }

  private regexAllowed(): boolean {
    const prev = this.prev;
    if (!prev) return true;
    if (prev.kind === 'punct') return this.afterPunct(prev);
    if (prev.kind !== 'word' || !REGEX_AFTER_WORD.has(prev.text)) return false;
    return !(this.prev2?.kind === 'punct' && this.prev2.text === '.');
  }

  // After `=>` a regex may start; after any other `>` it is a division.
  private afterPunct(prev: Token): boolean {
    if (REGEX_AFTER_PUNCT.has(prev.text)) return true;
    const before = this.prev2;
    if (prev.text !== '>' || !before) return false;
    return before.text === '=' && before.line === prev.line && before.col + 1 === prev.col;
  }

  // Returns false when the slash is not a regex, so the caller reads it as a punct.
  private regex(): boolean {
    const src = this.src;
    const start = this.i;
    let j = start + 1;
    let inClass = false;
    while (j < src.length) {
      const ch = src[j];
      if (ch === '\n' || ch === '\r') return false;
      if (ch === '\\') j += 1;
      else if (ch === '[') inClass = true;
      else if (ch === ']') inClass = false;
      else if (ch === '/' && !inClass) break;
      j += 1;
    }
    if (j >= src.length) return false;
    FLAGS.lastIndex = j + 1;
    const flags = FLAGS.exec(src)?.[0] ?? '';
    const end = j + 1 + flags.length;
    this.push(this.make('regex', src.slice(start, end), start));
    this.i = end;
    return true;
  }
}

export function tokenize(text: string): Token[] {
  return new Lexer(text).run();
}
