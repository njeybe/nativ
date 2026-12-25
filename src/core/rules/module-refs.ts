// Reads the modules a JavaScript or TypeScript file imports, re-exports and exports.
// Pure: text in, data out. It works on tokens, not a syntax tree, so a broken statement is skipped.

import { tokenize, type Token } from './js-tokens.js';

export interface ModuleRef {
  spec: string;
  /** Line of the statement's first word. */
  line: number;
  via: 'import' | 'export' | 'require' | 'dynamic';
  typeOnly: boolean;
  /** Names taken from the module; '*' for all of it, empty for a bare `import 'x'`. */
  names: string[];
  /** The statement's tokens joined by one space, for the baseline. */
  text: string;
}

export interface ModuleExports {
  /** Names passed on from another module: `export { a as b } from 'x'`, or an import exported later. */
  from: Map<string, { spec: string; name: string; typeOnly: boolean }>;
  /** Names the file declares itself. */
  own: Set<string>;
  /** Modules passed on whole with `export *`. */
  stars: { spec: string; typeOnly: boolean }[];
}

interface Binding {
  spec: string;
  name: string;
  typeOnly: boolean;
}

interface Local {
  local: string;
  name: string;
  typeOnly: boolean;
}

interface ListItem {
  name: string;
  alias: string;
  typeOnly: boolean;
}

interface Pending {
  exported: string;
  local: string;
  typeOnly: boolean;
}

interface RefInfo {
  first: number;
  last: number;
  via: ModuleRef['via'];
  typeOnly: boolean;
  names: string[];
}

const OPEN = new Set(['(', '[', '{']);
const CLOSE = new Set([')', ']', '}']);
const MODIFIERS = new Set(['declare', 'abstract', 'async']);
const NAMED_DECLARATIONS = new Set(['class', 'interface', 'type', 'enum', 'namespace', 'module']);
const STATEMENT_WORDS = new Set([
  'export', 'import', 'const', 'let', 'var', 'function', 'class', 'async', 'interface', 'enum',
  'declare', 'abstract',
]);
const OPERATORS = new Set('=,([{+-*/?:&|!<>.%^~'.split(''));

function isPunct(token: Token | undefined, text: string): boolean {
  return token?.kind === 'punct' && token.text === text;
}

function isWord(token: Token | undefined, text?: string): boolean {
  if (token?.kind !== 'word') return false;
  return text === undefined || token.text === text;
}

function isStringLike(token: Token | undefined): boolean {
  return token?.kind === 'string' || token?.kind === 'template';
}

function isName(token: Token | undefined): boolean {
  return token?.kind === 'word' || token?.kind === 'string';
}

function render(token: Token): string {
  if (token.kind === 'string') return `'${token.text}'`;
  if (token.kind === 'template') return `\`${token.text}\``;
  return token.text;
}

const PROMISE_MEMBERS = new Set(['then', 'catch', 'finally']);

class Reader {
  readonly refs: ModuleRef[] = [];
  readonly exports: ModuleExports = { from: new Map(), own: new Set(), stars: [] };
  private readonly imported = new Map<string, Binding>();
  private readonly pending: Pending[] = [];

  constructor(private readonly t: Token[]) {}

  read(): void {
    let depth = 0;
    let k = 0;
    while (k < this.t.length) {
      const token = this.t[k];
      if (token.kind === 'punct') {
        if (OPEN.has(token.text)) depth += 1;
        if (CLOSE.has(token.text)) depth = Math.max(0, depth - 1);
        k += 1;
        continue;
      }
      k = token.kind === 'word' && !this.isMember(k) ? this.word(k, depth) : k + 1;
    }
    this.settle();
  }

  // `obj.import` is a member; the dots of `...import('x')` are a spread.
  private isMember(k: number): boolean {
    return isPunct(this.t[k - 1], '.') && !isPunct(this.t[k - 2], '.');
  }

  // Handles a word at k and returns where reading goes on.
  private word(k: number, depth: number): number {
    const token = this.t[k];
    const topLevel = depth === 0 || token.col === 0;
    if (token.text === 'import') {
      if (isPunct(this.t[k + 1], '(')) return this.call(k, 'dynamic');
      return topLevel ? this.importStatement(k) : k + 1;
    }
    if (token.text === 'export') return topLevel ? this.exportStatement(k) : k + 1;
    if (token.text === 'require' && isPunct(this.t[k + 1], '(')) return this.call(k, 'require');
    return k + 1;
  }

  private add(info: RefInfo, specAt: number): void {
    const { first, last, via, typeOnly, names } = info;
    const text = this.t.slice(first, last + 1).map(render).join(' ');
    const spec = this.t[specAt].text;
    this.refs.push({ spec, line: this.t[first].line, via, typeOnly, names, text });
  }

  // import('x') and require('x'), with a plain string or a template without ${}.
  private call(k: number, via: 'dynamic' | 'require'): number {
    const spec = this.t[k + 2];
    const after = this.t[k + 3];
    const plain = isStringLike(spec) && !spec.text.includes('${');
    if (!plain || !(isPunct(after, ')') || isPunct(after, ','))) return k + 1;
    const last = isPunct(after, ')') ? k + 3 : k + 2;
    const typeOnly = via === 'dynamic' && this.isImportType(k, last);
    this.add({ first: k, last, via, typeOnly, names: ['*'] }, k + 2);
    return k + 1;
  }

  // `typeof import('x')` and `import('x').Name` are types; a promise only has these members.
  private isImportType(k: number, last: number): boolean {
    const before = this.t[k - 1];
    if (before?.kind === 'word' && before.text === 'typeof') return true;
    if (!isPunct(this.t[last], ')') || !isPunct(this.t[last + 1], '.')) return false;
    const member = this.t[last + 2];
    if (member?.kind !== 'word') return false;
    return !PROMISE_MEMBERS.has(member.text);
  }

  // Resolves `export { a }` against the imports, wherever in the file they sit.
  private settle(): void {
    for (const item of this.pending) {
      const binding = this.imported.get(item.local);
      if (!binding) {
        this.exports.own.add(item.exported);
        continue;
      }
      const typeOnly = binding.typeOnly || item.typeOnly;
      this.exports.from.set(item.exported, { spec: binding.spec, name: binding.name, typeOnly });
    }
    for (const name of this.exports.own) this.exports.from.delete(name);
  }

  // Reads `a, b as c, type d, 'e-f' as g` between braces. Returns the index after the brace.
  private list(open: number): { items: ListItem[]; next: number } | undefined {
    const items: ListItem[] = [];
    let k = open + 1;
    while (k < this.t.length && !isPunct(this.t[k], '}')) {
      const start = k;
      while (k < this.t.length && !isPunct(this.t[k], ',') && !isPunct(this.t[k], '}')) k += 1;
      if (k >= this.t.length) return undefined;
      const item = this.listItem(this.t.slice(start, k));
      if (item) items.push(item);
      if (isPunct(this.t[k], ',')) k += 1;
    }
    if (k >= this.t.length) return undefined;
    return { items, next: k + 1 };
  }

  private listItem(parts: Token[]): ListItem | undefined {
    let words = parts;
    let typeOnly = false;
    const marked = isWord(words[0], 'type') && words.length >= 2;
    if (marked && !(isWord(words[1], 'as') && words.length === 3)) {
      typeOnly = true;
      words = words.slice(1);
    }
    if (!isName(words[0])) return undefined;
    const alias = words.length >= 3 && isWord(words[1], 'as') ? words[2].text : words[0].text;
    return { name: words[0].text, alias, typeOnly };
  }

  // `from 'x'` at k. Returns the index of the path, or -1.
  private fromPath(k: number): number {
    if (!isWord(this.t[k], 'from')) return -1;
    return this.t[k + 1]?.kind === 'string' ? k + 1 : -1;
  }

  private importStatement(first: number): number {
    let k = first + 1;
    if (this.t[k]?.kind === 'string') {
      this.add({ first, last: k, via: 'import', typeOnly: false, names: [] }, k);
      return k + 1;
    }
    const typeOnly = this.hasTypeModifier(k);
    if (typeOnly) k += 1;
    if (isWord(this.t[k]) && isPunct(this.t[k + 1], '=')) {
      return this.importEquals(first, k, typeOnly);
    }
    const clauses = this.importClauses(k, typeOnly);
    if (!clauses) return first + 1;
    const path = this.fromPath(clauses.next);
    if (path === -1) return first + 1;
    const spec = this.t[path].text;
    for (const entry of clauses.locals) {
      this.imported.set(entry.local, { spec, name: entry.name, typeOnly: entry.typeOnly });
    }
    const all = clauses.locals.length > 0 && clauses.locals.every((entry) => entry.typeOnly);
    const names = clauses.locals.map((entry) => entry.name);
    this.add({ first, last: path, via: 'import', typeOnly: typeOnly || all, names }, path);
    return path + 1;
  }

  private hasTypeModifier(k: number): boolean {
    if (!isWord(this.t[k], 'type')) return false;
    const next = this.t[k + 1];
    if (isPunct(next, '{') || isPunct(next, '*')) return true;
    if (!isWord(next)) return false;
    return !(next.text === 'from' && this.t[k + 2]?.kind === 'string');
  }

  // Reads `a`, `* as ns` and `{ ... }` parts, separated by commas, up to `from`.
  private importClauses(
    start: number,
    stmtType: boolean,
  ): { locals: Local[]; next: number } | undefined {
    const locals: Local[] = [];
    let k = start;
    for (;;) {
      const token = this.t[k];
      if (isWord(token)) {
        locals.push({ local: token.text, name: 'default', typeOnly: stmtType });
        k += 1;
      } else if (isPunct(token, '*') && isWord(this.t[k + 1], 'as') && isWord(this.t[k + 2])) {
        locals.push({ local: this.t[k + 2].text, name: '*', typeOnly: stmtType });
        k += 3;
      } else if (isPunct(token, '{')) {
        const parsed = this.list(k);
        if (!parsed) return undefined;
        for (const item of parsed.items) {
          locals.push({ local: item.alias, name: item.name, typeOnly: stmtType || item.typeOnly });
        }
        k = parsed.next;
      } else {
        return undefined;
      }
      if (!isPunct(this.t[k], ',')) return { locals, next: k };
      k += 1;
    }
  }

  // import x = require('y')
  private importEquals(first: number, at: number, typeOnly: boolean): number {
    const spec = this.t[at + 4];
    const closed = isPunct(this.t[at + 3], '(') && isPunct(this.t[at + 5], ')');
    if (!isWord(this.t[at + 2], 'require') || !closed || !isStringLike(spec)) return first + 1;
    this.imported.set(this.t[at].text, { spec: spec.text, name: '*', typeOnly });
    this.add({ first, last: at + 5, via: 'require', typeOnly, names: ['*'] }, at + 4);
    return at + 6;
  }

  private exportStatement(first: number): number {
    let k = first + 1;
    let typeOnly = false;
    const marked = isPunct(this.t[k + 1], '{') || isPunct(this.t[k + 1], '*');
    if (isWord(this.t[k], 'type') && marked) {
      typeOnly = true;
      k += 1;
    }
    if (isPunct(this.t[k], '*')) return this.exportStar(first, k, typeOnly);
    if (isPunct(this.t[k], '{')) return this.exportList(first, k, typeOnly);
    if (isWord(this.t[k], 'default')) return this.exportDefault(k + 1);
    return this.exportDeclaration(k);
  }

  private exportStar(first: number, star: number, typeOnly: boolean): number {
    let alias: string | undefined;
    let at = star + 1;
    if (isWord(this.t[at], 'as') && isName(this.t[at + 1])) {
      alias = this.t[at + 1].text;
      at += 2;
    }
    const path = this.fromPath(at);
    if (path === -1) return first + 1;
    const spec = this.t[path].text;
    if (alias === undefined) this.exports.stars.push({ spec, typeOnly });
    else this.exports.from.set(alias, { spec, name: '*', typeOnly });
    this.add({ first, last: path, via: 'export', typeOnly, names: ['*'] }, path);
    return path + 1;
  }

  private exportList(first: number, open: number, typeOnly: boolean): number {
    const parsed = this.list(open);
    if (!parsed) return first + 1;
    const path = this.fromPath(parsed.next);
    if (path === -1) {
      for (const item of parsed.items) {
        const marked = typeOnly || item.typeOnly;
        this.pending.push({ exported: item.alias, local: item.name, typeOnly: marked });
      }
      return parsed.next;
    }
    const spec = this.t[path].text;
    for (const item of parsed.items) {
      const marked = typeOnly || item.typeOnly;
      this.exports.from.set(item.alias, { spec, name: item.name, typeOnly: marked });
    }
    const all = parsed.items.length > 0 && parsed.items.every((item) => item.typeOnly);
    const names = parsed.items.map((item) => item.name);
    this.add({ first, last: path, via: 'export', typeOnly: typeOnly || all, names }, path);
    return path + 1;
  }

  private exportDefault(k: number): number {
    const name = this.t[k];
    const next = this.t[k + 1];
    const endsHere = !next || isPunct(next, ';') || isPunct(next, '}');
    const alone = endsHere || (next.line > name.line && next.kind !== 'punct');
    if (isWord(name) && alone) {
      this.pending.push({ exported: 'default', local: name.text, typeOnly: false });
      return k + 1;
    }
    this.exports.own.add('default');
    return k;
  }

  private exportDeclaration(start: number): number {
    let k = start;
    while (isWord(this.t[k]) && (MODIFIERS.has(this.t[k].text) || this.isConstEnum(k))) k += 1;
    const word = this.t[k];
    if (!isWord(word)) return start;
    if (word.text === 'function') {
      k += isPunct(this.t[k + 1], '*') ? 2 : 1;
      return this.declareName(k);
    }
    if (NAMED_DECLARATIONS.has(word.text)) return this.declareName(k + 1);
    if (word.text === 'const' || word.text === 'let' || word.text === 'var') {
      return this.declareVariables(k + 1);
    }
    return start;
  }

  private isConstEnum(k: number): boolean {
    return isWord(this.t[k], 'const') && isWord(this.t[k + 1], 'enum');
  }

  private declareName(k: number): number {
    if (!isWord(this.t[k])) return k;
    this.exports.own.add(this.t[k].text);
    return k + 1;
  }

  // Records every declared name. Returns the end of the first binding, so that the
  // initializer is read like any other code.
  private declareVariables(start: number): number {
    let k = start;
    let resume = -1;
    for (;;) {
      k = this.bindTarget(k);
      if (resume === -1) resume = k;
      k = this.skipTypeAndInit(k);
      if (!isPunct(this.t[k], ',') || !this.startsDeclarator(k + 1)) return resume;
      k += 1;
    }
  }

  // After a comma, a declarator is a name or pattern that continues like one.
  private startsDeclarator(k: number): boolean {
    const token = this.t[k];
    if (isPunct(token, '{') || isPunct(token, '[')) return true;
    if (!isWord(token)) return false;
    const next = this.t[k + 1];
    if (!next) return true;
    if (next.kind !== 'punct') return next.line > token.line;
    return ['=', ',', ':', ';'].includes(next.text);
  }

  private bindTarget(k: number): number {
    const token = this.t[k];
    if (isWord(token)) {
      this.exports.own.add(token.text);
      return k + 1;
    }
    if (isPunct(token, '{') || isPunct(token, '[')) return this.bindPattern(k);
    return k;
  }

  private bindPattern(open: number): number {
    const isObject = isPunct(this.t[open], '{');
    const close = isObject ? '}' : ']';
    let k = open + 1;
    while (k < this.t.length && !isPunct(this.t[k], close)) {
      const before = k;
      while (isPunct(this.t[k], '.') || isPunct(this.t[k], ',')) k += 1;
      const keyed = isObject && isPunct(this.t[k + 1], ':');
      k = this.bindTarget(keyed ? k + 2 : k);
      if (isPunct(this.t[k], '=')) k = this.skipValue(k + 1, close);
      if (k === before) k += 1;
    }
    return k + 1;
  }

  // Skips an expression up to a comma or the closing bracket at its own level.
  private skipValue(start: number, close: string): number {
    let depth = 0;
    let k = start;
    while (k < this.t.length) {
      const token = this.t[k];
      if (token.kind === 'punct') {
        if (depth === 0 && (token.text === ',' || token.text === close)) return k;
        if (OPEN.has(token.text)) depth += 1;
        if (CLOSE.has(token.text)) depth -= 1;
      }
      k += 1;
    }
    return k;
  }

  // Skips `: Type` and `= value` after a binding, up to a comma or the statement end.
  private skipTypeAndInit(start: number): number {
    let depth = 0;
    let k = start;
    while (k < this.t.length) {
      const token = this.t[k];
      if (token.kind === 'punct') {
        if (depth === 0 && (token.text === ',' || token.text === ';')) return k;
        if (OPEN.has(token.text)) depth += 1;
        if (CLOSE.has(token.text)) depth -= 1;
        if (depth < 0) return k;
      } else if (depth === 0 && this.startsStatement(token, this.t[k - 1])) {
        return k;
      }
      k += 1;
    }
    return k;
  }

  private startsStatement(token: Token, prev: Token): boolean {
    if (token.line <= prev.line || !STATEMENT_WORDS.has(token.text)) return false;
    return !(prev.kind === 'punct' && OPERATORS.has(prev.text));
  }
}

export function readModule(text: string): { refs: ModuleRef[]; exports: ModuleExports } {
  const reader = new Reader(tokenize(text));
  reader.read();
  return { refs: reader.refs, exports: reader.exports };
}
