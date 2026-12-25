// Readers for test reports: text in, test cases out. No file or process access.
export interface TestCase {
  name: string;
  status: 'passed' | 'failed' | 'skipped';
  message?: string;
}

/** The cases read, and a note when the report was longer than the limits. */
export type ReadCases = TestCase[] & { cut?: string };

export const REPORT_LIMITS = { maxBytes: 5 * 1024 * 1024, maxCases: 10_000 } as const;

const ENTITIES: Record<string, string> = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" };
const MESSAGE_MAX = 500;

function decode(text: string): string {
  return text.replace(/&(#x[0-9a-fA-F]+|#\d+|[a-zA-Z]+);/g, (whole, body: string) => {
    if (body.startsWith('#x')) return String.fromCodePoint(parseInt(body.slice(2), 16));
    if (body.startsWith('#')) return String.fromCodePoint(parseInt(body.slice(1), 10));
    return ENTITIES[body] ?? whole;
  });
}

function cutNote(bytes: number, cases: number): string | undefined {
  if (bytes > REPORT_LIMITS.maxBytes) return `the report is over ${REPORT_LIMITS.maxBytes} bytes, so it was cut`;
  if (cases > REPORT_LIMITS.maxCases) return `the report has over ${REPORT_LIMITS.maxCases} cases, so it was cut`;
  return undefined;
}

function finish(cases: TestCase[], note: string | undefined): ReadCases {
  const out: ReadCases = cases.slice(0, REPORT_LIMITS.maxCases);
  const tooMany = cases.length > REPORT_LIMITS.maxCases;
  const cut = note ?? (tooMany ? cutNote(0, cases.length) : undefined);
  if (cut) out.cut = cut;
  return out;
}

const TAG = /<(\/?)([A-Za-z_][\w:.-]*)((?:\s+[^\s=>/]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>/y;
const ATTR = /([^\s=>/]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;

function attributes(raw: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const m of raw.matchAll(ATTR)) out[m[1]] = decode(m[2] ?? m[3] ?? '');
  return out;
}

interface Open {
  name: string;
  status: TestCase['status'];
  message?: string;
}

/** JUnit XML: every testcase, named by its enclosing testsuites and its own name joined by " > ". */
export function readJunit(xml: string): ReadCases {
  const over = xml.length > REPORT_LIMITS.maxBytes;
  const text = over ? xml.slice(0, REPORT_LIMITS.maxBytes) : xml;
  const note = over ? cutNote(xml.length, 0) : undefined;
  const cases: TestCase[] = [];
  const suites: string[] = [];
  let current: Open | null = null;
  let failing = false;
  let body = '';
  let pos = 0;
  while (pos < text.length && cases.length <= REPORT_LIMITS.maxCases) {
    const lt = text.indexOf('<', pos);
    if (lt < 0) break;
    if (failing) body += decode(text.slice(pos, lt));
    pos = lt;
    if (text.startsWith('<![CDATA[', pos)) {
      const end = text.indexOf(']]>', pos);
      const stop = end < 0 ? text.length : end;
      if (failing) body += text.slice(pos + 9, stop);
      pos = end < 0 ? text.length : end + 3;
      continue;
    }
    if (text.startsWith('<!--', pos) || text.startsWith('<?', pos) || text.startsWith('<!', pos)) {
      const close = text.startsWith('<!--', pos) ? '-->' : '>';
      const end = text.indexOf(close, pos);
      pos = end < 0 ? text.length : end + close.length;
      continue;
    }
    TAG.lastIndex = pos;
    const m = TAG.exec(text);
    if (!m) {
      pos += 1;
      continue;
    }
    pos = TAG.lastIndex;
    const [, closing, tag, raw, selfClosing] = m;
    const attrs = closing ? {} : attributes(raw);
    if (tag === 'testsuite') {
      if (closing) suites.pop();
      else if (!selfClosing) suites.push(attrs.name ?? '');
    } else if (tag === 'testcase') {
      if (closing) {
        if (current) cases.push(current);
        current = null;
      } else {
        const name = [...suites, attrs.name ?? ''].filter(Boolean).join(' > ');
        current = { name, status: 'passed' };
        if (selfClosing) {
          cases.push(current);
          current = null;
        }
      }
    } else if (tag === 'failure' || tag === 'error') {
      if (closing) {
        if (current && !current.message && body.trim()) current.message = body.trim().slice(0, MESSAGE_MAX);
        failing = false;
      } else if (current) {
        current.status = 'failed';
        if (attrs.message) current.message = attrs.message.slice(0, MESSAGE_MAX);
        failing = !selfClosing;
        body = '';
      }
    } else if (tag === 'skipped' && !closing && current && current.status !== 'failed') {
      current.status = 'skipped';
    }
  }
  return finish(cases, note);
}

interface Point {
  indent: number;
  seq: number;
  isParent: boolean;
  testCase: TestCase;
}

const POINT = /^(\s*)(not ok|ok)\b\s*(\d+)?\s*(?:-\s*)?(.*)$/;
const DIRECTIVE = /\s+#\s*(skip|todo)\b.*$/i;
const ERROR_LINE = /^\s*(?:error|message):\s*(.+)$/;

function pointFrom(line: string, seq: number): Point | null {
  const m = POINT.exec(line);
  if (!m) return null;
  const skipped = DIRECTIVE.test(m[4]);
  const name = m[4].replace(DIRECTIVE, '').trim();
  const failed = m[2] === 'not ok' && !skipped;
  const status = skipped ? 'skipped' : failed ? 'failed' : 'passed';
  return { indent: m[1].length, seq, isParent: false, testCase: { name, status } };
}

/** TAP: ok / not ok lines with # SKIP and # TODO; a subtest's parent line is not a case of its own. */
export function readTap(text: string): ReadCases {
  const over = text.length > REPORT_LIMITS.maxBytes;
  const lines = (over ? text.slice(0, REPORT_LIMITS.maxBytes) : text).split(/\r?\n/);
  const open: Point[] = [];
  const all: Point[] = [];
  let last: Point | null = null;
  for (const line of lines) {
    const point = pointFrom(line, all.length);
    if (!point) {
      const err = ERROR_LINE.exec(line);
      if (err && last && last.testCase.status === 'failed' && !last.testCase.message) {
        last.testCase.message = err[1].replace(/^['"]|['"]$/g, '').slice(0, MESSAGE_MAX);
      }
      continue;
    }
    while (open.length && open[open.length - 1].indent > point.indent) {
      open.pop();
      point.isParent = true;
    }
    open.push(point);
    all.push(point);
    last = point;
  }
  const leaves = all.filter((p) => !p.isParent).map((p) => p.testCase);
  return finish(leaves, over ? cutNote(text.length, 0) : undefined);
}
