import type { Token } from './js-tokens.js';

const upper = /\b(?:SELECT\s+.+?\s+FROM|INSERT\s+INTO|DELETE\s+FROM|(?:CREATE|ALTER|DROP)\s+TABLE|TRUNCATE)\b/;
const name = '(?:[a-zA-Z_]\\w*|"[^"]+"|`[^`]+`|\\[[^\\]]+\\])';
const table = name + '(?:\\.' + name + ')*';
const column = '(?:\\*|' + table + '(?:\\.\\*|\\([^()]*\\))?)';
const lower = [
  'select ' + column + '(?: *, *' + column + ')* from ' + table,
  'insert into ' + table + ' *(?:\\(|\\b(?:values|select)\\b)',
  'update ' + table + ' set ' + name + ' *=',
  'delete from ' + table + ' *(?:;|\\bwhere\\b)',
];
const shapes = new RegExp('\\b(?:' + [
  ...lower, 'UPDATE ' + table + ' SET\\b', 'WITH ' + name + ' AS *\\(',
].join('|') + ')');

export function sqlIn(tokens: Token[]): { text: string; line: number }[] {
  const result = [];
  for (const { kind, text, line } of tokens) {
    if (kind !== 'string' && kind !== 'template') continue;
    const sql = text.replace(/\s+/g, ' ');
    if (upper.test(sql) || shapes.test(sql)) result.push({ text, line });
  }
  return result;
}

const parts = /--[^\n]*|\/\*[\s\S]*?\*\/|'(?:''|[^'])*'|"[^"]*"|`[^`]*`|\[[^\]]*\]|\$\{\}|:\w+|\w+|\S/g;
const identifier = new RegExp('^' + name + '$');
const unquote = (value: string) => value.replace(/^["`\[]|["`\]]$/g, '');
const endsFrom = /^(?:where|group|order|having|limit|union|returning|set|on|values|;)$/;

function relation(words: string[], start: number): string | null {
  let i = start;
  if (words[i] === 'if') {
    i++;
    if (words[i] === 'not') i++;
    if (words[i] === 'exists') i++;
  }
  if (!words[i] || !identifier.test(words[i])) return null;
  while (words[i + 1] === '.') {
    i += 2;
    if (!words[i] || !identifier.test(words[i])) return null;
  }
  if (words[i + 1] === '(' && !['into', 'table'].includes(words[start - 1])) return null;
  return unquote(words[i]);
}

export function tablesIn(sql: string): string[] {
  const words = (sql.toLowerCase().match(parts) ?? []).filter((w) => !w.startsWith('--') && !w.startsWith('/*'));
  const names = [];
  const aliases = new Set<string>();
  const from = new Set<number>();
  const functions = new Set<number>();
  let depth = 0;
  for (let i = 0; i < words.length; i++) {
    const word = words[i];
    const prev = words[i - 1];
    if (word === '(') {
      depth++;
      if (['extract', 'trim', 'substring', 'overlay'].includes(prev)) functions.add(depth);
    } else if (word === ')') {
      functions.delete(depth);
      from.delete(depth--);
    } else if (endsFrom.test(word)) {
      from.delete(depth);
    } else if (word === 'as' && words[i + 1] === '(' && prev && identifier.test(prev)) {
      aliases.add(unquote(prev));
    }
    if (word === 'from') {
      if (functions.has(depth) || prev === 'distinct') continue;
      from.add(depth);
    } else if (word === 'truncate') {
      if (words[i + 1] === 'table') continue;
    } else if (word !== ',' || !from.has(depth)) {
      if (!['join', 'into', 'update', 'table'].includes(word)) continue;
    }
    const value = relation(words, i + 1);
    if (value) names.push(value);
  }
  return names.filter((value) => !aliases.has(value));
}
