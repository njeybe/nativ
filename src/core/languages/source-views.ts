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

/** Both views of a source. A language without "syntax" gets the source back in both. */
export function sourceViews(source: string, language: LanguageDefinition): SourceViews {
  if (!language.syntax) return { code: source, text: source };
  const ranges = findRanges(source, language.syntax);
  return {
    code: blankRanges(source, ranges, ['comment', 'string']),
    text: blankRanges(source, ranges, ['comment']),
  };
}

/** One pass; a comment or string is skipped whole, so the markers inside it start nothing. */
function findRanges(source: string, syntax: Syntax): Range[] {
  const openers = openersOf(syntax);
  const ranges: Range[] = [];
  let at = 0;
  while (at < source.length) {
    const opener = openers.find((o) => source.startsWith(o.open, at));
    if (!opener) {
      at += 1;
      continue;
    }
    const scanned = scanFrom(source, at, opener);
    ranges.push(scanned.range);
    at = scanned.resume;
  }
  return ranges;
}

/** The comment or string body that opens at `at`, and where the scan goes on after it. */
function scanFrom(source: string, at: number, opener: Opener): { range: Range; resume: number } {
  const bodyStart = at + opener.open.length;
  if (opener.kind === 'line') {
    const end = lineBreakFrom(source, bodyStart);
    return { range: { start: at, end, kind: 'comment' }, resume: end };
  }
  if (opener.kind === 'block') {
    const closeAt = source.indexOf(opener.close, bodyStart);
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
