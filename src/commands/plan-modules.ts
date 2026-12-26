import fs from 'node:fs';
import path from 'node:path';
import pc from 'picocolors';
import { confirm, refuseHeadless } from '../modules/gate/index.js';
import {
  checkModuleMap, createGraph, diskFiles, isScript, type ModuleMap, type ModuleSpec,
} from '../modules/guards/index.js';
import {
  parseJsonLoose, resolveMainRoot, resolveState, statePath, withFileLockSync, writeJsonAtomicSync,
} from '../modules/state/index.js';

export interface PlanModulesOptions {
  yes?: boolean;
  json?: boolean;
}

export interface ModuleMapDiff {
  added: string[];
  removed: string[];
  changed: string[];
  loosened: string[];
}

type Read<T> = { ok: true; value: T } | { ok: false; reason: string };
type PackageJson = {
  name?: string;
  main?: string;
  exports?: unknown;
  workspaces?: string[] | { packages?: string[] };
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
};
interface Workspace { dir: string; name: string; pkg: PackageJson }

const SOURCE_FILE = /\.(?:ts|tsx|mts|cts|js|jsx|mjs|cjs)$/;
const DECLARATION = /\.d\.[cm]?ts$/;
const BUILD_OUTPUT = /(^|\/)(dist|build|out)\//;
const ENTRY_EXTENSIONS = ['ts', 'tsx', 'mts', 'cts', 'js', 'jsx', 'mjs', 'cjs'];

function fail(message: string): void {
  console.error(pc.red(`✖ ${message}`));
  process.exitCode = 1;
}

function rootOf(targetDirArg?: string): string {
  return resolveMainRoot(path.resolve(targetDirArg || process.cwd()));
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const isDir = (dir: string): boolean => fs.existsSync(dir) && fs.statSync(dir).isDirectory();

const difference = (a: string[], b: string[]): string[] => a.filter((item) => !b.includes(item));

const listOrNone = (items: string[]): string => (items.length ? items.join(', ') : 'none');

function moduleMapPath(root: string): string {
  return statePath(resolveState(root), 'moduleMap');
}

function readMapFile(file: string): Read<unknown> {
  try {
    return { ok: true, value: parseJsonLoose(fs.readFileSync(path.resolve(file), 'utf8')) };
  } catch (error) {
    return { ok: false, reason: `The module map file cannot be read: ${(error as Error).message}` };
  }
}

/** The map already in the project; a broken one is replaced, so it is reported rather than compared. */
function readCurrent(file: string): { map: ModuleMap | null; problem: string | null } {
  if (!fs.existsSync(file)) return { map: null, problem: null };
  let raw: unknown;
  try {
    raw = parseJsonLoose(fs.readFileSync(file, 'utf8'));
  } catch (error) {
    return { map: null, problem: `is not valid JSON (${(error as Error).message})` };
  }
  const [first] = checkModuleMap(raw);
  if (first) return { map: null, problem: `is invalid (${first.path}: ${first.message})` };
  return { map: raw as ModuleMap, problem: null };
}

function moduleLoosening(name: string, before: ModuleSpec, after: ModuleSpec): string[] {
  const lines: string[] = [];
  if (after.mayImport === '*') {
    if (before.mayImport !== '*') lines.push(`${name} may now import any module`);
  } else if (before.mayImport !== '*') {
    for (const dep of difference(after.mayImport, before.mayImport)) {
      lines.push(`${name} may now import ${dep}`);
    }
  }
  for (const entry of difference(after.entry ?? [], before.entry ?? [])) {
    lines.push(`${name} has a new entry ${entry}`);
  }
  for (const exported of difference(after.exports ?? [], before.exports ?? [])) {
    lines.push(`${name} exports ${exported}`);
  }
  for (const glob of difference(before.owns, after.owns)) {
    lines.push(`${name} no longer owns ${glob}`);
  }
  return lines;
}

function packageLoosening(
  before: Record<string, string[]>,
  after: Record<string, string[]>,
): string[] {
  const removed = difference(Object.keys(before), Object.keys(after));
  const lines = removed.map((pkg) => `package ${pkg} removed`);
  for (const pkg of difference(Object.keys(before), removed)) {
    for (const mod of difference(before[pkg], after[pkg])) {
      lines.push(`package ${pkg} no longer lists ${mod}`);
    }
  }
  return lines;
}

/** What a new module map changes against the current one, and every loosening it makes. */
export function diffModuleMaps(before: ModuleMap | null, after: ModuleMap): ModuleMapDiff {
  const old = before?.modules ?? {};
  const next = after.modules;
  const shared = Object.keys(next).filter((name) => name in old);
  const removed = difference(Object.keys(old), Object.keys(next));
  const loosened = [
    ...removed.map((name) => `module ${name} removed`),
    ...packageLoosening(before?.packages ?? {}, after.packages ?? {}),
    ...shared.flatMap((name) => moduleLoosening(name, old[name], next[name])),
  ];
  return {
    added: difference(Object.keys(next), Object.keys(old)),
    removed,
    changed: shared.filter((name) => JSON.stringify(old[name]) !== JSON.stringify(next[name])),
    loosened,
  };
}

function printDiff(diff: ModuleMapDiff): void {
  console.log(`\n  Modules added: ${listOrNone(diff.added)}`);
  console.log(`  Modules removed: ${listOrNone(diff.removed)}`);
  console.log(`  Modules changed: ${listOrNone(diff.changed)}`);
  for (const reason of diff.loosened) console.log(pc.yellow(`  Loosens: ${reason}`));
}

function writeModuleMap(file: string, map: ModuleMap): void {
  withFileLockSync(file, () => writeJsonAtomicSync(file, map));
}

export async function runPlanModules(file: string, targetDirArg?: string, options: PlanModulesOptions = {}) {
  if (refuseHeadless('nativ plan modules', 'Ask the owner to run it in a terminal.')) return;
  const root = rootOf(targetDirArg);
  const read = readMapFile(file);
  if (!read.ok) {
    fail(read.reason);
    return;
  }
  const problems = checkModuleMap(read.value);
  if (problems.length) {
    fail(`The module map is invalid:\n${problems.map((p) => `  ${p.path}: ${p.message}`).join('\n')}`);
    return;
  }
  const next = read.value as ModuleMap;
  const target = moduleMapPath(root);
  const current = readCurrent(target);
  if (current.problem) console.log(pc.yellow(`\n  The current module map ${current.problem}; it is replaced.`));
  const diff = diffModuleMaps(current.map, next);
  printDiff(diff);
  if (!options.yes && !(await confirm('\n  Write this module map? [y/N] '))) {
    console.log(pc.dim('  Nothing changed.\n'));
    return;
  }
  try {
    writeModuleMap(target, next);
  } catch (error) {
    fail(`The module map cannot be written: ${(error as Error).message}`);
    return;
  }
  if (options.json) console.log(JSON.stringify(diff, null, 2));
  else console.log(pc.green('\n✔ Module map written\n'));
}

// ---- suggestion: a first map from today's layout, written nowhere ----

const moduleName = (raw: string): string =>
  raw.replace(/^@/, '').replace(/[^A-Za-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '');

function readPackage(file: string): PackageJson {
  return parseJsonLoose<PackageJson>(fs.readFileSync(file, 'utf8'));
}

function yamlListItems(text: string): string[] {
  const items = text.split('\n').map((line) => /^\s*-\s*['"]?([^'"#]+?)['"]?\s*$/.exec(line)?.[1]);
  return items.filter((item): item is string => item !== undefined);
}

function workspacePatterns(root: string): string[] {
  const pkgFile = path.join(root, 'package.json');
  const pkg: PackageJson = fs.existsSync(pkgFile) ? readPackage(pkgFile) : {};
  const declared = Array.isArray(pkg.workspaces) ? pkg.workspaces : pkg.workspaces?.packages ?? [];
  const pnpmFile = path.join(root, 'pnpm-workspace.yaml');
  const pnpm = fs.existsSync(pnpmFile) ? yamlListItems(fs.readFileSync(pnpmFile, 'utf8')) : [];
  return [...declared, ...pnpm];
}

function childDirs(root: string, parent: string): string[] {
  const abs = path.join(root, parent);
  if (!isDir(abs)) return [];
  return fs.readdirSync(abs, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => `${parent}/${entry.name}`);
}

function packageDirs(root: string, pattern: string): string[] {
  const clean = pattern.replace(/^\.\//, '').replace(/\/+$/, '');
  if (clean.startsWith('!')) return [];
  const candidates = clean.endsWith('/*') ? childDirs(root, clean.slice(0, -2)) : [clean];
  return candidates.filter((dir) => fs.existsSync(path.join(root, dir, 'package.json')));
}

function workspacesOf(root: string): Workspace[] {
  const dirs = [...new Set(workspacePatterns(root).flatMap((pattern) => packageDirs(root, pattern)))];
  return dirs.map((dir) => {
    const pkg = readPackage(path.join(root, dir, 'package.json'));
    return { dir, pkg, name: pkg.name ?? path.posix.basename(dir) };
  });
}

function exportCandidates(field: unknown): string[] {
  if (typeof field === 'string') return [field];
  if (!isObject(field)) return [];
  const dot = field['.'];
  if (typeof dot === 'string') return [dot];
  return isObject(dot) ? Object.values(dot).filter((v): v is string => typeof v === 'string') : [];
}

/** The package's main or export, when it names a source file that exists on disk. */
function sourceEntry(root: string, ws: Workspace): string | null {
  const candidates = [ws.pkg.main, ...exportCandidates(ws.pkg.exports)];
  for (const candidate of candidates) {
    if (typeof candidate !== 'string') continue;
    const rel = path.posix.normalize(candidate.replace(/^\.\//, ''));
    const isSource = SOURCE_FILE.test(rel) && !DECLARATION.test(rel) && !BUILD_OUTPUT.test(rel);
    if (!isSource || rel.startsWith('../') || path.posix.isAbsolute(rel)) continue;
    const entry = `${ws.dir}/${rel}`;
    if (fs.existsSync(path.join(root, entry))) return entry;
  }
  return null;
}

function monorepoMap(root: string, found: Workspace[]): ModuleMap {
  const moduleByPackage = new Map(found.map((ws) => [ws.name, moduleName(ws.name)]));
  const modules: Record<string, ModuleSpec> = {};
  for (const ws of found) {
    const name = moduleName(ws.name);
    const entry = sourceEntry(root, ws);
    const deps = Object.keys({ ...ws.pkg.dependencies, ...ws.pkg.devDependencies });
    const mayImport = [...new Set(deps.map((dep) => moduleByPackage.get(dep)))]
      .filter((mod): mod is string => mod !== undefined && mod !== name)
      .sort();
    modules[name] = { owns: [`${ws.dir}/**`], mayImport, ...(entry ? { entry: [entry] } : {}) };
  }
  return { version: 1, layout: 'monorepo', modules };
}

/** The folder under the source root that a file belongs to; null for files directly in it. */
function folderOf(file: string, prefix: string): string | null {
  if (!file.startsWith(prefix)) return null;
  const parts = file.slice(prefix.length).split('/');
  return parts.length > 1 ? parts[0] : null;
}

function monolithMap(root: string): ModuleMap {
  const disk = diskFiles(root);
  const base = ['src', 'app', 'lib'].find((dir) => isDir(path.join(root, dir))) ?? '';
  const prefix = base ? `${base}/` : '';
  const folders = new Map<string, string[]>();
  for (const file of disk.list.filter(isScript)) {
    const folder = folderOf(file, prefix);
    if (folder) folders.set(folder, [...(folders.get(folder) ?? []), file]);
  }
  const graph = createGraph(disk);
  const modules: Record<string, ModuleSpec> = {};
  for (const [folder, group] of [...folders].sort(([a], [b]) => a.localeCompare(b))) {
    const deps = new Set<string>();
    for (const file of group) {
      for (const ref of graph.refs(file)) {
        const other = ref.target.kind === 'file' ? folderOf(ref.target.path, prefix) : null;
        if (other && other !== folder) deps.add(moduleName(other));
      }
    }
    const index = ENTRY_EXTENSIONS.map((ext) => `${prefix}${folder}/index.${ext}`).find((p) => disk.has(p));
    modules[moduleName(folder)] = {
      owns: [`${prefix}${folder}/**`],
      mayImport: [...deps].sort(),
      ...(index ? { entry: [index] } : {}),
    };
  }
  return { version: 1, layout: 'modular-monolith', modules };
}

/** A first module map: one per workspace package, or one per folder under the source root. */
export function suggestModuleMap(root: string): ModuleMap {
  const found = workspacesOf(root);
  return found.length ? monorepoMap(root, found) : monolithMap(root);
}

export async function runPlanSuggestModules(targetDirArg?: string) {
  const root = rootOf(targetDirArg);
  let map: ModuleMap;
  try {
    map = suggestModuleMap(root);
  } catch (error) {
    fail(`The project cannot be read: ${(error as Error).message}`);
    return;
  }
  if (Object.keys(map.modules).length === 0) {
    fail('No module folder with code was found; add code under src/ first.');
    return;
  }
  if (map.layout === 'modular-monolith') {
    console.error(pc.dim("This describes today's code. Remove the imports that should not exist."));
  }
  console.log(JSON.stringify(map, null, 2));
}
