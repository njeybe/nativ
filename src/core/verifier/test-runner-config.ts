import path from 'node:path';
import { z } from 'zod';
import {
  isSnapshotFile, matchesTarget, normalizeSlashes, readShippedRunnerFile, snapshotPatterns,
} from '../../modules/state/index.js';

/** One way a test setting or script now runs fewer tests; `line` is a line of the new text. */
export interface RunnerWeakening {
  kind: 'runs_nothing' | 'runs_fewer';
  detail: string;
  line?: number;
}

// Path patterns are globs, as target files are. Line patterns are regexes, as in language files.
const pathPatterns = z.array(z.string().min(1)).min(1);
const linePatterns = z.array(z.string().min(1));

const runnerConfigSchema = z
  .object({
    files: pathPatterns,
    narrowing: linePatterns,
    widening: linePatterns,
  })
  .strict();

const runnerSettingsSchema = z
  .object({
    configs: z.array(runnerConfigSchema).min(1),
    snapshots: snapshotPatterns,
  })
  .strict();

export type RunnerSettings = z.infer<typeof runnerSettingsSchema>;
type RunnerConfig = RunnerSettings['configs'][number];

/** Parses a settings file; the error names the file, the field and any bad pattern. */
export function parseRunnerSettings(raw: unknown, file: string): RunnerSettings {
  const result = runnerSettingsSchema.safeParse(raw);
  if (!result.success) {
    const issues = result.error.issues.map((issue) => {
      return `${issue.path.join('.') || '(root)'}: ${issue.message}`;
    });
    throw new Error(`Invalid runner settings ${file}: ${issues.join('; ')}`);
  }
  for (const config of result.data.configs) {
    for (const pattern of [...config.narrowing, ...config.widening]) checkPattern(pattern, file);
  }
  return result.data;
}

function checkPattern(pattern: string, file: string): void {
  try {
    new RegExp(pattern);
  } catch (err) {
    const reason = (err as Error).message;
    throw new Error(`Invalid runner settings ${file}: "${pattern}" does not compile: ${reason}`);
  }
}

let shipped: RunnerSettings | undefined;

/** The settings shipped in data/test-runners.json, read once. A missing or invalid file throws. */
function shippedSettings(): RunnerSettings {
  if (shipped) return shipped;
  const { file, raw } = readShippedRunnerFile();
  shipped = parseRunnerSettings(raw, file);
  return shipped;
}

/** Whether a file sets which tests run, so its settings are compared. */
export function isRunnerConfig(file: string): boolean {
  return configFor(normalizeSlashes(file)) !== undefined;
}

/** The snapshot rule is in the state module, where the plan check reads it too. */
export { isSnapshotFile };

/** Whether a settings file, as text, holds a widening setting: one that selects which tests run. */
export function holdsWideningSetting(file: string, text: string): boolean {
  const config = configFor(normalizeSlashes(file));
  if (!config) return false;
  const rows = rowsOf(text);
  return config.widening.some((pattern) => settingsOf(rows, pattern).length > 0);
}

function configFor(rel: string): RunnerConfig | undefined {
  return shippedSettings().configs.find((config) =>
    config.files.some((pattern) => matchesTarget(rel, pattern)));
}

/**
 * Tests that a change to one settings file, or to its test scripts, now runs less of.
 * `before` and `after` are the two texts; text that does not parse is compared line by line.
 */
export function compareRunnerConfig(
  file: string,
  before: string,
  after: string,
): RunnerWeakening[] {
  const rel = normalizeSlashes(file);
  const config = configFor(rel);
  if (!config) return [];
  if (path.posix.basename(rel) !== 'package.json') return compareLines(rel, before, after, config);
  const was = testScripts(before);
  const now = testScripts(after);
  if (!was || !now) return compareLines(rel, before, after, config);
  return [...compareScripts({ was, now, after, config }), ...compareBlocks(rel, before, after)];
}

/** The test runners' blocks in package.json, each read with the patterns of this config file. */
const PACKAGE_BLOCKS: Record<string, string> = {
  jest: 'jest.config.js',
  vitest: 'vitest.config.ts',
  mocha: '.mocharc.js',
  // AVA has no config family of its own, so its block is read with the package.json patterns.
  ava: 'package.json',
};

/** A command that runs nothing: echo, true, a colon, exit 0 or a comment. */
const NOOP = /^(?:echo\b|true$|:$|exit 0$|#)/;
/** Every shell operator, so each program of a command is checked on its own. */
const ANY_OPERATOR = /&&|\|\||;|\|/;
/** The joins that chain a script's commands: && and ;. */
const JOINED = /&&|;/;

const packageScripts = z.object({ scripts: z.record(z.string(), z.string()).optional() });

/** The test scripts of a package.json text; null when the text cannot be parsed. */
function testScripts(text: string): Map<string, string> | null {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return null;
  }
  const parsed = packageScripts.safeParse(raw);
  if (!parsed.success) return null;
  return new Map(Object.entries(parsed.data.scripts ?? {}).filter(([name]) => isTestScript(name)));
}

/** Scripts named test, or starting with test: or test-. */
function isTestScript(name: string): boolean {
  return name === 'test' || name.startsWith('test:') || name.startsWith('test-');
}

interface Scripts {
  was: Map<string, string>;
  now: Map<string, string>;
  after: string;
  config: RunnerConfig;
}

function compareScripts(scripts: Scripts): RunnerWeakening[] {
  return [...scripts.was].flatMap(([name, before]) => {
    const after = scripts.now.get(name);
    // A dropped script is refused by the gate already, so it is not reported here.
    if (after === undefined) return [];
    return scriptFindings(name, before, after, scripts);
  });
}

function scriptFindings(
  name: string,
  before: string,
  after: string,
  scripts: Scripts,
): RunnerWeakening[] {
  const line = lineOfScript(scripts.after, name);
  if (runsNothing(after)) {
    if (runsNothing(before)) return [];
    return [finding('runs_nothing', `script '${name}' now runs nothing`, line)];
  }
  const { narrowing } = scripts.config;
  const flags = narrowing.flatMap((pattern) => flagsAdded(before, after, pattern));
  const parts = commandParts(before, JOINED);
  const ranBefore = parts.filter((part) => !NOOP.test(part));
  const lost = parts.length < 2 ? [] : parts.filter((part) => isLost(part, after, name, scripts));
  const details = [
    ...flags.map((flag) => `script '${name}' now leaves tests out: ${flag}`),
    ...lostDetails(name, lost, ranBefore),
  ];
  return details.map((detail) => finding('runs_fewer', detail, line));
}

const NAMED_PARTS = 3;

/** One finding naming up to three lost parts of a command, and counting the rest. */
function lostDetails(name: string, lost: string[], ranBefore: string[]): string[] {
  // Every part went: a list replaced by one runner command is not reported part by part.
  if (lost.length === 0 || lost.length === ranBefore.length) return [];
  const named = lost.slice(0, NAMED_PARTS).map(cut);
  const rest = lost.length - named.length;
  const more = rest > 0 ? ` and ${rest} more` : '';
  return [`script '${name}' no longer runs: ${named.join(', ')}${more}`];
}

function runsNothing(command: string): boolean {
  return commandParts(command, ANY_OPERATOR).every((part) => NOOP.test(part));
}

/** The non-empty parts of a command, split at the given operators. */
function commandParts(command: string, operator: RegExp): string[] {
  return command.split(operator).map((part) => part.trim()).filter((part) => part !== '');
}

/** Flags that a narrowing pattern matches in the new command more often than in the old one. */
function flagsAdded(before: string, after: string, pattern: string): string[] {
  const regex = new RegExp(pattern, 'g');
  const wasCount = countedMatches(before, regex).length;
  const nowMatches = countedMatches(after, regex);
  return nowMatches.length > wasCount ? [nowMatches[wasCount][0].trim()] : [];
}

const MARKER_FLAG = /-m$/;
const FILTER_RUNNER = /\b(?:pytest|py\.test|ava)\b/;

/** Matches that count: a -m is a filter only when its own command runs pytest or ava. */
function countedMatches(command: string, regex: RegExp) {
  return [...command.matchAll(regex)].filter((match) =>
    !MARKER_FLAG.test(match[0]) || runsFilterRunner(command.slice(0, match.index)));
}

/** Whether the command text before a -m runs pytest or ava; a python -m module does not count. */
function runsFilterRunner(before: string): boolean {
  const segments = before.split(ANY_OPERATOR);
  return FILTER_RUNNER.test(segments[segments.length - 1]);
}

/** A joined part the script ran before, which neither it nor another test script runs now. */
function isLost(part: string, after: string, name: string, scripts: Scripts): boolean {
  if (NOOP.test(part) || commandParts(after, JOINED).includes(part)) return false;
  return !gainedElsewhere(part, name, scripts);
}

/** Another test script runs this part now and did not run it before. */
function gainedElsewhere(part: string, name: string, scripts: Scripts): boolean {
  return [...scripts.now].some(([other, command]) =>
    other !== name
    && commandParts(command, JOINED).includes(part)
    && !commandParts(scripts.was.get(other) ?? '', JOINED).includes(part));
}

/** Line of a script's key in the package.json text, or undefined when it is not found. */
function lineOfScript(text: string, name: string): number | undefined {
  const at = text.split(/\r?\n/).findIndex((line) => line.trimStart().startsWith(`"${name}"`));
  return at < 0 ? undefined : at + 1;
}

const COMMENT = /^(?:\/\/|#|;|\/\*|\*|<!--)/;
const COVERAGE = /coverage/i;
const ADDOPTS = /^addopts\b/;
/** A -m or -k flag: it filters tests only after a runner on its line, or under addopts. */
const RUNNER_FLAG = /-[mk]$/;
/** Folders every project leaves out anyway: an exclude that names only these is normal. */
const USUAL_FOLDER = /^[*/]*(?:node_modules|dist|build|coverage)[*/]*$/;
const TEXT_LIMIT = 200;

interface Row {
  line: number;
  text: string;
  indent: number;
  /** True when the line, or a line it sits under, sets coverage. */
  covered: boolean;
  /** True when the line, or a line it sits under, is an addopts setting. */
  addopts: boolean;
}

/** A setting: its key line, and the text of that line with the lines indented under it. */
interface Setting {
  head: string;
  text: string;
  /** The words after the key: the values it names, quoted or spaced. */
  words: string[];
  line: number;
}

/** Content lines, each marked when it, or a line it sits under, is coverage or addopts. */
function rowsOf(text: string): Row[] {
  const rows: Row[] = [];
  const open: Row[] = [];
  text.split(/\r?\n/).forEach((raw, index) => {
    const trimmed = raw.trim();
    if (trimmed === '' || COMMENT.test(trimmed)) return;
    const indent = raw.length - raw.trimStart().length;
    while (open.length > 0 && open[open.length - 1].indent >= indent) open.pop();
    const parent: Row | undefined = open[open.length - 1];
    const covered = COVERAGE.test(trimmed) || parent?.covered === true;
    const addopts = ADDOPTS.test(trimmed) || parent?.addopts === true;
    const row: Row = { line: index + 1, text: trimmed, indent, covered, addopts };
    open.push(row);
    rows.push(row);
  });
  return rows;
}

/** The settings whose key line has a counted match of the pattern, outside coverage. */
function settingsOf(rows: Row[], pattern: string): Setting[] {
  const regex = new RegExp(pattern, 'g');
  return rows.flatMap((row, at) => {
    if (row.covered || !hasCountedMatch(row, regex)) return [];
    return [settingAt(rows, at)];
  });
}

/** A match counts, except a -m or -k with no runner before it on its line and not under addopts. */
function hasCountedMatch(row: Row, regex: RegExp): boolean {
  return [...row.text.matchAll(regex)].some((match) => {
    if (!RUNNER_FLAG.test(match[0])) return true;
    return row.addopts || runsFilterRunner(row.text.slice(0, match.index));
  });
}

function settingAt(rows: Row[], at: number): Setting {
  let end = at + 1;
  while (end < rows.length && rows[end].indent > rows[at].indent) end += 1;
  const own = rows.slice(at, end).map((row) => row.text);
  // Whitespace is not a change: a reformatted line is the same setting.
  const text = own.join('').replace(/\s/g, '');
  return { head: rows[at].text, text, words: valuesOf(own.join(' ')), line: rows[at].line };
}

const WORD_BREAK = /[^\w./*@-]+/;

/** The words of a setting after its key; a changed value shows even when the length does not. */
function valuesOf(raw: string): string[] {
  return raw.split(WORD_BREAK).filter((word) => word !== '').slice(1);
}

/** True for an exclude-like setting that names only usual folders, such as node_modules or dist. */
function onlyUsualFolders(text: string): boolean {
  const values = text.slice(text.search(/[:=]/) + 1);
  const names = [...values.matchAll(/(['"`])(.*?)\1/g)].map((match) => match[2]);
  return names.length > 0 && names.every((name) => USUAL_FOLDER.test(name));
}

function compareLines(
  file: string,
  before: string,
  after: string,
  config: RunnerConfig,
): RunnerWeakening[] {
  return compareRows(file, rowsOf(before), rowsOf(after), config);
}

/** The test runners' blocks that package.json holds, each compared with its config family. */
function compareBlocks(file: string, before: string, after: string): RunnerWeakening[] {
  const was = rowsOf(before);
  const now = rowsOf(after);
  return Object.entries(PACKAGE_BLOCKS).flatMap(([name, configFile]) => {
    const config = configFor(configFile);
    if (!config) throw new Error(`No runner config for ${configFile}`);
    const nowBlock = blockRows(now, name);
    // A first block is compared with no block at all, so only what it narrows is named.
    if (nowBlock.length === 0) return [];
    return compareRows(file, blockRows(was, name), nowBlock, config);
  });
}

/** The rows of a top-level key's block in package.json: its key line and the lines under it. */
function blockRows(rows: Row[], name: string): Row[] {
  const topIndent = rows[1]?.indent;
  const at = rows.findIndex((row) => row.indent === topIndent && row.text.startsWith(`"${name}"`));
  if (at < 0) return [];
  let end = at + 1;
  while (end < rows.length && rows[end].indent > rows[at].indent) end += 1;
  return rows.slice(at, end);
}

function compareRows(
  file: string,
  was: Row[],
  now: Row[],
  config: RunnerConfig,
): RunnerWeakening[] {
  const narrowed = config.narrowing.flatMap((pattern) => {
    const wasSettings = settingsOf(was, pattern).filter(isNotUsual);
    return grown(wasSettings, settingsOf(now, pattern).filter(isNotUsual));
  });
  const selecting = config.widening.flatMap((pattern) =>
    shrunk(settingsOf(was, pattern), settingsOf(now, pattern)));
  return [
    ...narrowed.map((setting) => settingFinding(file, 'now leaves tests out', setting)),
    ...selecting.map((setting) => settingFinding(file, 'now selects fewer tests', setting)),
  ];
}

function isNotUsual(setting: Setting): boolean {
  return !onlyUsualFolders(setting.text);
}

function settingFinding(file: string, verb: string, setting: Setting): RunnerWeakening {
  return finding('runs_fewer', `'${file}' ${verb}: ${cut(setting.head)}`, setting.line);
}

/** Narrowing settings that are new, or name more than the one they replaced (paired in order). */
function grown(was: Setting[], now: Setting[]): Setting[] {
  const gone = unmatched(was, now);
  return unmatched(now, was).filter((setting, at) =>
    at >= gone.length || namesMore(gone[at], setting));
}

/** Longer than the setting it replaced, or naming a value that the old one did not. */
function namesMore(old: Setting, setting: Setting): boolean {
  if (setting.text.length > old.text.length) return true;
  return setting.words.some((word) => !old.words.includes(word));
}

/** Selecting settings that are shorter than the setting they replaced (paired in order). */
function shrunk(was: Setting[], now: Setting[]): Setting[] {
  const gone = unmatched(was, now);
  return unmatched(now, was).filter((setting, at) =>
    at < gone.length && setting.text.length < gone[at].text.length);
}

/** Settings of `own` with no identical text left unpaired in `other`. */
function unmatched(own: Setting[], other: Setting[]): Setting[] {
  const spare = new Map<string, number>();
  for (const setting of other) spare.set(setting.text, (spare.get(setting.text) ?? 0) + 1);
  return own.filter((setting) => {
    const left = spare.get(setting.text) ?? 0;
    if (left === 0) return true;
    spare.set(setting.text, left - 1);
    return false;
  });
}

function finding(kind: RunnerWeakening['kind'], detail: string, line?: number): RunnerWeakening {
  return line === undefined ? { kind, detail } : { kind, detail, line };
}

function cut(text: string): string {
  return text.slice(0, TEXT_LIMIT);
}
