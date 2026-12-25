import { redactSecrets } from '../../modules/state/index.js';
import { tokenize } from './js-tokens.js';
import { isScript } from './rule-files.js';
import type { RuleCheck, RuleHit } from './rule-types.js';

const styles = /\.(?:css|scss|less|html|vue|svelte)$/i;
const hex = /(?<![\w&-])#(?:[a-f\d]{3,4}|[a-f\d]{6}|[a-f\d]{8})(?![\w-])/i;
const call = /\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch)\((?:[^()]|\([^()]*\))*\)/i;
const color = new RegExp(hex.source + '|' + call.source, 'gi');

export function coversColors(file: string): boolean {
  return styles.test(file) || isScript(file);
}

export function normalizeColor(raw: string): string | null {
  const value = raw.trim().toLowerCase().replace(/\s+/g, ' ');
  if (/var\(/.test(value) || value.match(color)?.[0] !== value) return null;
  if (value.startsWith('#') && value.length <= 5) return value.replace(/[^#]/g, '$&$&');
  return value;
}

function messageFor(colors: Map<string, Set<string>>, value: string, name?: string): string | null {
  if (name) {
    const approved = colors.get(name);
    if (!approved) return name + ' is not an approved design token';
    if (approved.has(value)) return null;
    return name + ' is ' + value + ', but the approved value is ' + [...approved].join(' or ');
  }
  for (const [token, values] of colors) {
    if (values.has(value)) return 'uses ' + value + '; that is the token ' + token;
  }
  return 'uses ' + value + ', which is not an approved design token';
}

function chunks(file: string, raw: string) {
  if (styles.test(file)) {
    const comments = /<!--[^]*?-->|\/\*[^]*?\*\/|(?<!:)\/\/[^\n]*/g;
    const text = raw.replace(comments, (part) => part.replace(/[^\n]/g, ' '));
    return [{ text, line: 1 }];
  }
  return tokenize(raw).filter(({ kind }) => kind === 'string' || kind === 'template');
}

export const checkDesignTokens: RuleCheck = ({ facts, files, source }) => {
  const hits: RuleHit[] = [];
  const colors = facts?.colors;
  if (!colors?.size) return hits;
  for (const file of files) {
    const raw = source.read(file);
    if (!raw) continue;
    const lines = raw.split('\n');
    for (const chunk of chunks(file, raw)) {
      let line = chunk.line;
      let start = 0;
      for (const match of chunk.text.matchAll(color)) {
        const value = normalizeColor(match[0]);
        if (!value) continue;
        const before = chunk.text.slice(start, match.index);
        line += before.split('\n').length - 1;
        start = match.index;
        const name = styles.test(file) ? /(--[\w-]+)\s*:\s*$/.exec(before)?.[1] : undefined;
        const message = messageFor(colors, value, name);
        if (!message) continue;
        const text = redactSecrets(lines[line - 1]).trim().replace(/\s+/g, ' ');
        hits.push({ file, line, message, text, what: name ?? value });
      }
    }
  }
  return hits;
};
