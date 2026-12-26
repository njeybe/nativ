// Reads the first property-test failure in tool output (fast-check, Hypothesis, proptest).
// Pure: takes text, never touches files or processes.

export interface PropertyFailure {
  tool: 'fast-check' | 'hypothesis' | 'proptest';
  failedAfter?: number;
  seed?: number;
  counterexample: string;
}

const COUNTEREXAMPLE_MAX = 500;
const NAMED_ENTITIES = new Map([
  ['quot', '"'], ['amp', '&'], ['lt', '<'], ['gt', '>'], ['apos', "'"],
]);

const FAST_CHECK_START = /Property failed after (\d+) tests/;
const FAST_CHECK_SEED = /\{ seed: (-?\d+)/;
const FAST_CHECK_STOP = /^(Shrunk \d+ time\(s\)|Hint:)/;
const HYPOTHESIS_START = /(?:Failing test case|Falsifying example): \w+\($/;
const PROPTEST_START = /minimal failing input: (.*)$/;
const PROPTEST_SUCCESSES = /\bsuccesses: (\d+)/;

function decodeEntity(whole: string, name: string): string {
  if (name.startsWith('#')) return String.fromCodePoint(Number(name.slice(1)));
  return NAMED_ENTITIES.get(name) ?? whole;
}

/** JUnit XML escapes the output; decode it so the same patterns match. */
function decodeEntities(text: string): string {
  return text.replace(/&(#\d{1,6}|[a-z]+);/g, decodeEntity);
}

/** Trims a line and drops the pytest "E" marker that prefixes assertion lines. */
function normalizeLine(line: string): string {
  return line.trim().replace(/^E\s+/, '');
}

function isBlockStart(line: string): boolean {
  return FAST_CHECK_START.test(line) || HYPOTHESIS_START.test(line) || PROPTEST_START.test(line);
}

/** Index of the first line from `from` that ends a block, or the line count. */
function blockEnd(lines: string[], from: number, isEnd: (line: string) => boolean): number {
  let end = from;
  while (end < lines.length && !isEnd(lines[end])) end += 1;
  return end;
}

function firstMatch(lines: string[], pattern: RegExp): RegExpExecArray | null {
  for (const line of lines) {
    const hit = pattern.exec(line);
    if (hit) return hit;
  }
  return null;
}

/** One line, single spaces, at most 500 characters and then "...". */
function formatCounterexample(raw: string): string {
  const flat = raw.replace(/\s+/g, ' ').trim();
  if (flat.length <= COUNTEREXAMPLE_MAX) return flat;
  return `${flat.slice(0, COUNTEREXAMPLE_MAX)}...`;
}

function readFastCheck(lines: string[], index: number): PropertyFailure | null {
  const start = FAST_CHECK_START.exec(lines[index]);
  if (!start) return null;
  const end = blockEnd(
    lines, index + 1,
    (line) => line === '' || FAST_CHECK_STOP.test(line) || isBlockStart(line),
  );
  const block = lines.slice(index + 1, end);
  const counterIndex = block.findIndex((line) => line.startsWith('Counterexample:'));
  if (counterIndex < 0) return null;
  const seed = firstMatch(block, FAST_CHECK_SEED);
  const raw = block.slice(counterIndex).join(' ').replace(/^Counterexample:/, '');
  return {
    tool: 'fast-check',
    failedAfter: Number(start[1]),
    ...(seed ? { seed: Number(seed[1]) } : {}),
    counterexample: formatCounterexample(raw),
  };
}

/** Covers the current "Failing test case" and the older "Falsifying example" wording. */
function readHypothesis(lines: string[], index: number): PropertyFailure | null {
  if (!HYPOTHESIS_START.test(lines[index])) return null;
  const end = blockEnd(lines, index + 1, (line) => line.startsWith(')') || isBlockStart(line));
  return {
    tool: 'hypothesis',
    counterexample: formatCounterexample(lines.slice(index + 1, end).join(' ')),
  };
}

/** proptest prints "successes: N" after the input, so the failing case is N + 1. */
function readProptest(lines: string[], index: number): PropertyFailure | null {
  const start = PROPTEST_START.exec(lines[index]);
  if (!start) return null;
  const end = blockEnd(
    lines, index + 1,
    (line) => PROPTEST_SUCCESSES.test(line) || isBlockStart(line),
  );
  const successes = end < lines.length ? PROPTEST_SUCCESSES.exec(lines[end]) : null;
  const raw = [start[1], ...lines.slice(index + 1, end)].join(' ');
  return {
    tool: 'proptest',
    ...(successes ? { failedAfter: Number(successes[1]) + 1 } : {}),
    counterexample: formatCounterexample(raw),
  };
}

const READERS = [readFastCheck, readHypothesis, readProptest];

/** The first property failure in the text, or null when none of the patterns match. */
export function readPropertyFailure(text: string): PropertyFailure | null {
  const lines = decodeEntities(text).split('\n').map(normalizeLine);
  for (let index = 0; index < lines.length; index += 1) {
    for (const read of READERS) {
      const failure = read(lines, index);
      if (failure) return failure;
    }
  }
  return null;
}
