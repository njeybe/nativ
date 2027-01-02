import type { LanguageDefinition } from './language-schema.js';

/** Two copies of one source with the same length and line breaks, so an offset means one place. */
export interface SourceViews {
  /** Comments and string contents blanked, for matching code. */
  code: string;
  /** Only comments blanked; string contents kept. */
  text: string;
}

type Syntax = NonNullable<LanguageDefinition['syntax']>;
type StringOpener = {
  open: string;
  kind: 'string';
  close: string;
  multiline: boolean;
  escape?: string;
};
type Opener =
  | { open: string; kind: 'line' }
  | { open: string; kind: 'block'; close: string }
  | StringOpener;
interface Range {
  start: number;
  end: number;
  kind: 'comment' | 'string';
}
interface Scan {
  range: Range;
  resume: number;
}

// A slash after one of these characters or words, or at a line start, opens a regular expression.
// The tilde is Ruby's match operator, as in x =~ /pattern/.
const EXPRESSION_PUNCTUATION = '(,=:[!&|?{};+>~';
const EXPRESSION_WORDS = ['return', 'typeof', 'case', 'in', 'of', 'when', 'if', 'unless', 'and'];

/** Both views of a source. A language without "syntax" gets the source back in both. */
export function sourceViews(source: string, language: LanguageDefinition): SourceViews {
  if (!language.syntax) return { code: source, text: source };
  const ranges = findRanges(source, language.syntax);
  return {
    code: blankRanges(source, ranges, ['comment', 'string']),
    text: blankRanges(source, ranges, ['comment']),
  };
}

/** One pass; a comment, string or pattern is skipped whole, so markers inside it start nothing. */
function findRanges(source: string, syntax: Syntax): Range[] {
  const openers = openersOf(syntax);
  const ranges: Range[] = [];
  let at = 0;
  while (at < source.length) {
    // A marker that only looks like a comment is code, so it is stepped over whole.
    const lookalike = syntax.notComments?.find((marker) => source.startsWith(marker, at));
    if (lookalike) {
      at += lookalike.length;
      continue;
    }
    const opener = openers.find((o) => markerStartsAt(source, at, o.open, syntax));
    const scanned = opener ? scanFrom(source, at, opener, syntax) : regexAt(source, at, syntax);
    if (!scanned) {
      at += 1;
      continue;
    }
    ranges.push(scanned.range);
    at = scanned.resume;
  }
  return ranges;
}

/** Whether the marker starts at `at`; a marker listed in "atLineStart" must also begin its line. */
function markerStartsAt(source: string, at: number, marker: string, syntax: Syntax): boolean {
  if (!source.startsWith(marker, at)) return false;
  const needsLineStart = syntax.atLineStart?.includes(marker) === true;
  return !needsLineStart || at === 0 || isLineBreak(source[at - 1]);
}

/** Where a block comment's close marker starts, from `from` on; -1 when no close marker does. */
function closeFrom(source: string, from: number, close: string, syntax: Syntax): number {
  let at = source.indexOf(close, from);
  while (at >= 0 && !markerStartsAt(source, at, close, syntax)) at = source.indexOf(close, at + 1);
  return at;
}

/** The comment or string body that opens at `at`, and where the scan goes on after it. */
function scanFrom(source: string, at: number, opener: Opener, syntax: Syntax): Scan {
  const bodyStart = at + opener.open.length;
  if (opener.kind === 'line') {
    const end = lineBreakFrom(source, bodyStart);
    return { range: { start: at, end, kind: 'comment' }, resume: end };
  }
  if (opener.kind === 'block') {
    const closeAt = closeFrom(source, bodyStart, opener.close, syntax);
    const end = closeAt < 0 ? source.length : closeAt + opener.close.length;
    return { range: { start: at, end, kind: 'comment' }, resume: end };
  }
  const body = scanString(source, bodyStart, opener);
  const range: Range = { start: bodyStart, end: body.contentEnd, kind: 'string' };
  return { range, resume: body.resume };
}

/** A string ends at its close marker, or at the line end when it is not multiline. */
function scanString(
  source: string,
  from: number,
  opener: StringOpener,
): { contentEnd: number; resume: number } {
  let at = from;
  while (at < source.length) {
    if (opener.escape && source.startsWith(opener.escape, at)) {
      at = pastEscape(source, at + opener.escape.length, opener.multiline);
    } else if (source.startsWith(opener.close, at)) {
      return { contentEnd: at, resume: at + opener.close.length };
    } else if (!opener.multiline && isLineBreak(source[at])) {
      return { contentEnd: at, resume: at };
    } else {
      at += 1;
    }
  }
  return { contentEnd: source.length, resume: source.length };
}

/** The position after what an escape protects; a line end is not protected, so it stays. */
function pastEscape(source: string, at: number, multiline: boolean): number {
  const protectsNext = at < source.length && (multiline || !isLineBreak(source[at]));
  return protectsNext ? at + 1 : at;
}

/** The body of the regular expression that the slash at `at` opens, if an expression starts. */
function regexAt(source: string, at: number, syntax: Syntax): Scan | null {
  if (!syntax.regexLiterals || source[at] !== '/' || !startsExpression(source, at)) return null;
  const close = regexCloseFrom(source, at + 1);
  if (close < 0) return null;
  // Blanked like string content, so a quote, backtick or comment marker inside it starts nothing.
  return { range: { start: at + 1, end: close, kind: 'string' }, resume: close + 1 };
}

/** Whether the slash at `at` comes where an expression can start, so it cannot be a division. */
function startsExpression(source: string, at: number): boolean {
  const before = source.slice(lineStartOf(source, at), at).trimEnd();
  if (before === '') return true;
  const last = before[before.length - 1];
  const word = /[\w$]+$/.exec(before)?.[0] ?? '';
  return EXPRESSION_PUNCTUATION.includes(last) || EXPRESSION_WORDS.includes(word);
}

/** The slash closing a regular expression body from `from` on, or -1 if the line ends first. */
function regexCloseFrom(source: string, from: number): number {
  let inClass = false;
  let at = from;
  while (at < source.length && !isLineBreak(source[at])) {
    const char = source[at];
    if (char === '\\') {
      at = pastEscape(source, at + 1, false);
      continue;
    }
    if (char === '/' && !inClass) return at;
    if (char === '[') inClass = true;
    if (char === ']') inClass = false;
    at += 1;
  }
  return -1;
}

/** The position where the line holding `at` starts. */
function lineStartOf(source: string, at: number): number {
  let start = at;
  while (start > 0 && !isLineBreak(source[start - 1])) start -= 1;
  return start;
}

/** Every marker, longest first, so that """ is found before the " it starts with. */
function openersOf(syntax: Syntax): Opener[] {
  const openers: Opener[] = [
    ...syntax.lineComments.map((open): Opener => ({ open, kind: 'line' })),
    ...syntax.blockComments.map(([open, close]): Opener => ({ open, kind: 'block', close })),
    ...syntax.strings.map((s): Opener => ({
      open: s.open,
      kind: 'string',
      close: s.close,
      multiline: s.multiline === true,
      escape: s.escape,
    })),
  ];
  return openers.sort((a, b) => b.open.length - a.open.length);
}

/** The first line break at or after `from`, or the end of the source when there is none. */
function lineBreakFrom(source: string, from: number): number {
  let at = from;
  while (at < source.length && !isLineBreak(source[at])) at += 1;
  return at;
}

function isLineBreak(char: string): boolean {
  return char === '\n' || char === '\r';
}

/** The source with every range of these kinds replaced by spaces; line breaks stay in place. */
function blankRanges(source: string, ranges: Range[], kinds: Range['kind'][]): string {
  let view = '';
  let cursor = 0;
  for (const range of ranges) {
    if (!kinds.includes(range.kind)) continue;
    view += source.slice(cursor, range.start);
    view += source.slice(range.start, range.end).replace(/[^\r\n]/g, ' ');
    cursor = range.end;
  }
  return view + source.slice(cursor);
}
