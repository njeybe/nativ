import {
  sourceViews, type LanguageDefinition, type SourceViews,
} from '../../modules/state/index.js';

/** One way the new test text is weaker than the old one; `line` is a line of the new text. */
export interface Weakening {
  kind: 'cases_removed' | 'assertions_removed' | 'skipped' | 'focused' | 'always_true' | 'early_return';
  detail: string;
  line?: number;
}

/** An assertion of the old text that is gone, with the assertion that replaced it when there is one. */
export interface ChangedExpectation {
  before: string | null;
  after: string | null;
  /** Line of the new text; absent when nothing replaced the old assertion. */
  line?: number;
}

export interface TestComparison {
  weakened: Weakening[];
  expectations: ChangedExpectation[];
}

/** A kind of line the patterns of a language count: an assertion, a test case, or a marker. */
export type Field = 'assertions' | 'cases' | 'skipped' | 'focused';
type WarnKey = 'alwaysTrue' | 'earlyReturn';
type Pair = [number, number];

const TEXT_LIMIT = 200;
const TABLE_LIMIT = 4_000_000;
const GUARD = /\b(?:if|guard|unless|else)\b/;

/** Counted kinds: fewer cases or assertions than before, or more markers (`grows`). */
const COUNTS: Array<{ field: Field; kind: Weakening['kind']; label: string; grows: boolean }> = [
  { field: 'cases', kind: 'cases_removed', label: 'test cases', grows: false },
  { field: 'assertions', kind: 'assertions_removed', label: 'assertions', grows: false },
  { field: 'skipped', kind: 'skipped', label: 'skip/todo marker(s)', grows: true },
  { field: 'focused', kind: 'focused', label: 'focus marker(s)', grows: true },
];

/** One version of a test file, as lines of its text view (comments blanked) and of its code view. */
interface Side {
  source: string;
  views: SourceViews;
  lines: string[];
  code: string[];
}

/** A statement: one line, or an assertion over several lines joined to one text. */
interface Unit {
  text: string;
  line: number;
  endLine: number;
  assertion: boolean;
}

interface Hit {
  line: number;
  text: string;
}

/** Compares two texts of one test file; counts use the code view, so comments add nothing. */
export function compareTests(
  before: string,
  after: string,
  language: LanguageDefinition,
): TestComparison {
  const was = sideOf(before, language);
  const now = sideOf(after, language);
  const wasUnits = unitsOf(was, countedPatterns(language, 'assertions'));
  const nowUnits = unitsOf(now, countedPatterns(language, 'assertions'));
  const pairs = commonPairs(wasUnits.map((unit) => unit.text), nowUnits.map((unit) => unit.text));
  const kept = new Set(pairs.map(([, j]) => j));
  const isNew = (line: number): boolean => !kept.has(unitAt(nowUnits, line));
  const wasHits = alwaysTrueHits(was, language);
  const nowHits = alwaysTrueHits(now, language);
  const hits = nowHits.length > wasHits.length ? nowHits.filter((hit) => isNew(hit.line)) : [];
  const exits = earlyReturnLines(now, language).filter(isNew);
  return {
    weakened: [
      ...countWeakenings(was, now, language),
      ...hits.map(alwaysTrueFinding),
      ...exits.map(earlyReturnFinding),
    ],
    expectations: changedExpectations(wasUnits, nowUnits, pairs, hits.map((hit) => hit.line)),
  };
}

function sideOf(source: string, language: LanguageDefinition): Side {
  const views = sourceViews(source, language);
  return { source, views, lines: views.text.split('\n'), code: views.code.split('\n') };
}

/** The "tests" and "warnTests" patterns of one kind, together. */
function countedPatterns(language: LanguageDefinition, field: Field): string[] {
  return [...(language.tests?.[field] ?? []), ...(language.warnTests?.[field] ?? [])];
}

function warnPatterns(language: LanguageDefinition, key: WarnKey): string[] {
  return language.warnTests?.[key] ?? [];
}

/** Offsets where the patterns match; two patterns that match at one offset count once. */
function startsOf(view: string, patterns: string[]): number[] {
  const starts = new Set<number>();
  for (const pattern of patterns) {
    for (const match of view.matchAll(new RegExp(pattern, 'gm'))) starts.add(match.index);
  }
  return [...starts];
}

function matcherOf(patterns: string[]): (line: string) => boolean {
  const regexes = patterns.map((pattern) => new RegExp(pattern));
  return (line) => regexes.some((regex) => regex.test(line));
}

function cut(text: string): string {
  return text.trim().slice(0, TEXT_LIMIT);
}

function countWeakenings(was: Side, now: Side, language: LanguageDefinition): Weakening[] {
  return COUNTS.flatMap(({ field, kind, label, grows }): Weakening[] => {
    const patterns = countedPatterns(language, field);
    const before = startsOf(was.views.code, patterns).length;
    const after = startsOf(now.views.code, patterns).length;
    if (grows) return after > before ? [{ kind, detail: `added ${after - before} ${label}` }] : [];
    if (after >= before) return [];
    const note = commentNote(was, now, patterns);
    return [{ kind, detail: `${label} went from ${before} to ${after}${note}` }];
  });
}

/** Markers that the raw text holds inside comments, counted only where the new text added some. */
function commentNote(was: Side, now: Side, patterns: string[]): string {
  const commented = commentedIn(now, patterns) - commentedIn(was, patterns);
  return commented > 0 ? ` (${commented} commented out)` : '';
}

function commentedIn(side: Side, patterns: string[]): number {
  return startsOf(side.source, patterns).length - startsOf(side.views.text, patterns).length;
}

/** Always-true checks that start in code, matched on the text view and not inside a string. */
function alwaysTrueHits(side: Side, language: LanguageDefinition): Hit[] {
  const { text, code } = side.views;
  const starts = new Set<number>();
  for (const offset of startsOf(text, warnPatterns(language, 'alwaysTrue'))) {
    // Past leading whitespace, so a blank line before the check is not taken as its start.
    let at = offset;
    while (at < text.length && /\s/.test(text[at])) at += 1;
    if (at < text.length && code[at] === text[at]) starts.add(at);
  }
  return [...starts].sort((a, b) => a - b).map((at) => {
    const line = text.slice(0, at).split('\n').length;
    return { line, text: cut(side.lines[line - 1]) };
  });
}

function alwaysTrueFinding({ line, text }: Hit): Weakening {
  return { kind: 'always_true', detail: `check that can never fail: ${text}`, line };
}

function earlyReturnFinding(line: number): Weakening {
  return { kind: 'early_return', detail: 'return skips the checks that follow it in the same test', line };
}

/** Lines of bare returns with a check later in the same test; guarded or nested returns are left out. */
function earlyReturnLines(side: Side, language: LanguageDefinition): number[] {
  const isReturn = matcherOf(warnPatterns(language, 'earlyReturn'));
  const isCheck = matcherOf(countedPatterns(language, 'assertions'));
  const isCase = matcherOf(countedPatterns(language, 'cases'));
  const lines: number[] = [];
  side.code.forEach((line, at) => {
    if (!isReturn(line) || guarded(side.code, at)) return;
    const check = nextCheck(side.code, at, isCheck, isCase);
    if (check < 0 || indentOf(side.lines[at]) > indentOf(side.lines[check])) return;
    lines.push(at + 1);
  });
  return lines;
}

/** Index of the first check after `from` that comes before the next test, or -1. */
function nextCheck(
  code: string[],
  from: number,
  isCheck: (line: string) => boolean,
  isCase: (line: string) => boolean,
): number {
  for (let at = from + 1; at < code.length; at += 1) {
    if (isCase(code[at])) return -1;
    if (isCheck(code[at])) return at;
  }
  return -1;
}

function guarded(code: string[], at: number): boolean {
  return GUARD.test(code[at]) || (at > 0 && GUARD.test(code[at - 1]));
}

function indentOf(line: string): number {
  return line.length - line.trimStart().length;
}

/** Statements of one version: each line, and each assertion up to the line its brackets close. */
function unitsOf(side: Side, assertionPatterns: string[]): Unit[] {
  const isAssertion = matcherOf(assertionPatterns);
  const units: Unit[] = [];
  let at = 0;
  while (at < side.code.length) {
    const assertion = isAssertion(side.code[at]);
    const end = assertion ? statementEnd(side.code, at) : at;
    const text = side.lines.slice(at, end + 1).map((line) => line.trim()).join(' ');
    units.push({ text, line: at + 1, endLine: end + 1, assertion });
    at = end + 1;
  }
  return units;
}

/**
 * The statements of one text whose first line a pattern of the field matches, as text. Comments
 * are not read, so a commented-out line is no statement.
 */
export function statementsWith(text: string, language: LanguageDefinition, field: Field): string[] {
  const side = sideOf(text, language);
  const matches = matcherOf(countedPatterns(language, field));
  return unitsOf(side, countedPatterns(language, 'assertions'))
    .filter((unit) => matches(side.code[unit.line - 1]))
    .map((unit) => cut(textOfStatement(side, unit)));
}

/** One annotation: @Test, @Test(args), [Fact], [InlineData(new[] { 1 })] or #[Test]. */
const ANNOTATION = String.raw`(?:@[\w.]+(?:\((?:[^()]|\([^()]*\))*\))?|#?\[(?:[^\[\]]|\[[^\[\]]*\])*\])`;
/** A bare marker (annotations, or a lone `test(`) names no test; the signature under it does. */
const MARKER = new RegExp(String.raw`^(?:${ANNOTATION}(?:\s+${ANNOTATION})*|[\w.$]+\()$`);

/** A statement's text; a bare marker line is read together with the signature after it. */
function textOfStatement(side: Side, unit: Unit): string {
  if (unit.assertion || !MARKER.test(side.code[unit.line - 1].trim())) return unit.text;
  const at = side.code.findIndex((line, index) => index >= unit.line && isSignature(line));
  return at < 0 ? unit.text : `${unit.text} ${side.lines[at].trim()}`;
}

/** A code line that is neither blank nor another marker. */
function isSignature(line: string): boolean {
  const text = line.trim();
  return text !== '' && !MARKER.test(text);
}

/** The last line of the statement at `start`; a statement whose brackets never close stays one line. */
function statementEnd(code: string[], start: number): number {
  let depth = 0;
  for (let at = start; at < code.length; at += 1) {
    const opened = code[at].match(/[([{]/g)?.length ?? 0;
    const closed = code[at].match(/[)\]}]/g)?.length ?? 0;
    depth += opened - closed;
    if (depth <= 0) return at;
  }
  return start;
}

function unitAt(units: Unit[], line: number): number {
  return units.findIndex((unit) => unit.line <= line && line <= unit.endLine);
}

/** Index pairs of a longest common subsequence; the shared head and tail need no table. */
function commonPairs(a: string[], b: string[]): Pair[] {
  let head = 0;
  while (head < a.length && head < b.length && a[head] === b[head]) head += 1;
  let tail = 0;
  while (tail < a.length - head && tail < b.length - head
    && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail += 1;
  const middleA = a.slice(head, a.length - tail);
  const middleB = b.slice(head, b.length - tail);
  // A whole-file rewrite is one hunk instead of a table too big to hold.
  const middle = middleA.length * middleB.length > TABLE_LIMIT ? [] : lcsPairs(middleA, middleB);
  const pairs: Pair[] = [];
  for (let k = 0; k < head; k += 1) pairs.push([k, k]);
  for (const [i, j] of middle) pairs.push([i + head, j + head]);
  for (let k = tail; k > 0; k -= 1) pairs.push([a.length - k, b.length - k]);
  return pairs;
}

function lcsPairs(a: string[], b: string[]): Pair[] {
  const width = b.length + 1;
  const table = new Uint32Array((a.length + 1) * width);
  for (let i = a.length - 1; i >= 0; i -= 1) {
    for (let j = b.length - 1; j >= 0; j -= 1) {
      const cell = i * width + j;
      table[cell] = a[i] === b[j]
        ? table[cell + width + 1] + 1
        : Math.max(table[cell + width], table[cell + 1]);
    }
  }
  const pairs: Pair[] = [];
  let ai = 0;
  let bi = 0;
  while (ai < a.length && bi < b.length) {
    if (a[ai] === b[bi]) {
      pairs.push([ai, bi]);
      ai += 1;
      bi += 1;
    } else if (table[(ai + 1) * width + bi] >= table[ai * width + bi + 1]) {
      ai += 1;
    } else {
      bi += 1;
    }
  }
  return pairs;
}

/** Positions of the assertions in `own` with no equal assertion left in `other`. */
function unmatchedAssertions(own: Unit[], other: Unit[]): number[] {
  const spare = new Map<string, number>();
  for (const unit of other) {
    if (unit.assertion) spare.set(unit.text, (spare.get(unit.text) ?? 0) + 1);
  }
  return own.flatMap((unit, at) => {
    if (!unit.assertion) return [];
    const left = spare.get(unit.text) ?? 0;
    if (left === 0) return [at];
    spare.set(unit.text, left - 1);
    return [];
  });
}

/** Lines of `own` with no equal line left unpaired in `other`; each line of `other` pairs once. */
export function unpaired(own: string[], other: string[]): string[] {
  const spare = tally(other);
  return own.filter((line) => !takeOne(spare, line));
}

/** How many times each line occurs. */
export function tally(lines: string[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const line of lines) counts.set(line, (counts.get(line) ?? 0) + 1);
  return counts;
}

/** Takes one copy of the line from the tally; false when none is left. */
export function takeOne(counts: Map<string, number>, line: string): boolean {
  const left = counts.get(line) ?? 0;
  if (left === 0) return false;
  counts.set(line, left - 1);
  return true;
}

/** Gone assertions paired in order with added ones of the same hunk. */
function changedExpectations(
  was: Unit[],
  now: Unit[],
  pairs: Pair[],
  reported: number[],
): ChangedExpectation[] {
  const gone = unmatchedAssertions(was, now);
  const added = unmatchedAssertions(now, was);
  const anchors: Pair[] = [...pairs, [was.length, now.length]];
  const found: ChangedExpectation[] = [];
  let fromWas = 0;
  let fromNow = 0;
  for (const [toWas, toNow] of anchors) {
    const goneHere = gone.filter((at) => at >= fromWas && at < toWas);
    const addedHere = added.filter((at) => at >= fromNow && at < toNow);
    goneHere.forEach((at, n) => {
      const replacement = n < addedHere.length ? now[addedHere[n]] : undefined;
      if (!replacement) {
        found.push({ before: cut(was[at].text), after: null });
      } else if (!reported.some((line) => replacement.line <= line && line <= replacement.endLine)) {
        found.push({ before: cut(was[at].text), after: cut(replacement.text), line: replacement.line });
      }
    });
    fromWas = toWas + 1;
    fromNow = toNow + 1;
  }
  return found;
}
