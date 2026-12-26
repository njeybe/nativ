import fs from 'node:fs';
import { matchesTarget, normalizeSlashes, resolveState, statePath } from '../../modules/state/index.js';

export const MODULE_MAP_LIMITS = { maxModules: 200 };

const LAYOUTS = ['modular-monolith', 'monorepo'];
const NAME_PATTERN = /^[A-Za-z0-9_-]+$/;
const MAP_FIELDS = ['version', 'layout', 'modules', 'packages'];
const MODULE_FIELDS = ['owns', 'except', 'entry', 'mayImport', 'exports', 'note'];

export interface ModuleSpec {
  owns: string[];
  except?: string[];
  entry?: string[];
  mayImport: string[] | '*';
  exports?: string[];
  note?: string;
}

export interface ModuleMap {
  version: 1;
  layout: 'modular-monolith' | 'monorepo';
  modules: Record<string, ModuleSpec>;
  packages?: Record<string, string[]>;
}

export interface ModuleProblem {
  path: string;
  message: string;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function unknownFields(value: Record<string, unknown>, allowed: string[], path: string): ModuleProblem[] {
  return Object.keys(value)
    .filter((key) => !allowed.includes(key))
    .map((key) => ({ path: `${path}.${key}`, message: 'unknown field' }));
}

function isSafePath(entry: string): boolean {
  const normal = normalizeSlashes(entry);
  if (normal.trim() === '' || normal.startsWith('/') || /^[A-Za-z]:/.test(normal)) return false;
  return !normal.split('/').includes('..');
}

function isExportName(entry: string): boolean {
  return /^[A-Za-z_$][\w$]*$/.test(entry);
}

function relativeFile(file: string): string {
  return normalizeSlashes(file).replace(/^\.\//, '');
}

function listProblems(
  list: unknown,
  path: string,
  check: (entry: string) => boolean,
  message: string,
): ModuleProblem[] {
  if (!Array.isArray(list)) return [{ path, message: 'must be a list' }];
  return list.flatMap((entry, i) => {
    return typeof entry === 'string' && check(entry) ? [] : [{ path: `${path}[${i}]`, message }];
  });
}

function pathProblems(list: unknown, path: string): ModuleProblem[] {
  if (Array.isArray(list) && list.length === 0) return [{ path, message: 'needs at least one path' }];
  return listProblems(list, path, isSafePath, 'must be a relative path without ..');
}

function moduleNameProblems(list: unknown, path: string, known: string[]): ModuleProblem[] {
  return listProblems(list, path, (entry) => known.includes(entry), 'names an unknown module');
}

function nameProblems(name: string, path: string): ModuleProblem[] {
  if (NAME_PATTERN.test(name)) return [];
  return [{ path, message: 'name must be letters, digits, - or _' }];
}

function specProblems(name: string, spec: unknown, known: string[], path: string): ModuleProblem[] {
  if (!isObject(spec)) return [{ path, message: 'must be an object' }];
  const problems = [...nameProblems(name, path), ...unknownFields(spec, MODULE_FIELDS, path)];
  problems.push(...pathProblems(spec.owns, `${path}.owns`));
  if (spec.except !== undefined) problems.push(...pathProblems(spec.except, `${path}.except`));
  if (spec.entry !== undefined) problems.push(...pathProblems(spec.entry, `${path}.entry`));
  if (spec.mayImport !== '*') {
    problems.push(...moduleNameProblems(spec.mayImport, `${path}.mayImport`, known));
  }
  if (spec.exports !== undefined) {
    problems.push(...listProblems(spec.exports, `${path}.exports`, isExportName, 'must be an export name'));
  }
  if (spec.note !== undefined && typeof spec.note !== 'string') {
    problems.push({ path: `${path}.note`, message: 'must be a string' });
  }
  return problems;
}

function entryProblems(spec: Record<string, unknown>, path: string): ModuleProblem[] {
  if (!Array.isArray(spec.entry) || !Array.isArray(spec.owns)) return [];
  const owns = spec.owns.filter((glob): glob is string => typeof glob === 'string');
  return spec.entry.flatMap((entry, i) => {
    if (typeof entry !== 'string' || !isSafePath(entry)) return [];
    const inside = owns.some((glob) => matchesTarget(entry, glob));
    return inside ? [] : [{ path: `${path}.entry[${i}]`, message: 'is outside the module owns' }];
  });
}

function packageProblems(packages: unknown, known: string[]): ModuleProblem[] {
  if (!isObject(packages)) return [{ path: 'moduleMap.packages', message: 'must be an object' }];
  return Object.entries(packages).flatMap(([name, modules]) => {
    return moduleNameProblems(modules, `moduleMap.packages.${name}`, known);
  });
}

/** Every problem of a module map with its path; an empty list means valid. */
export function checkModuleMap(raw: unknown): ModuleProblem[] {
  if (!isObject(raw)) return [{ path: 'moduleMap', message: 'must be an object' }];
  const problems = unknownFields(raw, MAP_FIELDS, 'moduleMap');
  if (raw.version !== 1) problems.push({ path: 'moduleMap.version', message: 'must be 1' });
  if (!LAYOUTS.includes(String(raw.layout))) {
    problems.push({ path: 'moduleMap.layout', message: 'must be modular-monolith or monorepo' });
  }
  if (!isObject(raw.modules)) {
    return [...problems, { path: 'moduleMap.modules', message: 'must be an object' }];
  }
  const names = Object.keys(raw.modules);
  if (names.length === 0) problems.push({ path: 'moduleMap.modules', message: 'needs at least one module' });
  if (names.length > MODULE_MAP_LIMITS.maxModules) {
    problems.push({ path: 'moduleMap.modules', message: 'has more than 200 modules' });
  }
  for (const name of names) {
    const path = `moduleMap.modules.${name}`;
    problems.push(...specProblems(name, raw.modules[name], names, path));
    const spec = raw.modules[name];
    if (isObject(spec)) problems.push(...entryProblems(spec, path));
  }
  if (raw.packages !== undefined) problems.push(...packageProblems(raw.packages, names));
  return problems;
}

function ownsFile(file: string, spec: ModuleSpec): boolean {
  if (!spec.owns.some((glob) => matchesTarget(file, glob))) return false;
  return !(spec.except ?? []).some((glob) => matchesTarget(file, glob));
}

/** The module that owns a file, honouring except; null when no module owns it. */
export function moduleOf(map: ModuleMap, file: string): string | null {
  const target = relativeFile(file);
  const owner = Object.keys(map.modules).find((name) => ownsFile(target, map.modules[name]));
  return owner ?? null;
}

/** Whether a file is one of a module's entries; an entry may be a glob such as `src/db/*.ts`. */
export function isEntry(entry: string[], file: string): boolean {
  return entry.some((pattern) => matchesTarget(relativeFile(file), pattern));
}

/** Files that two or more modules own; checked only for the files given. */
export function overlaps(map: ModuleMap, files: string[]): { file: string; modules: string[] }[] {
  return files.flatMap((file) => {
    const target = relativeFile(file);
    const modules = Object.keys(map.modules).filter((name) => ownsFile(target, map.modules[name]));
    return modules.length > 1 ? [{ file: target, modules }] : [];
  });
}

/** Reads nativ's module map from the project state; null when the file does not exist. */
export function loadModuleMap(root: string): ModuleMap | null {
  const file = statePath(resolveState(root), 'moduleMap');
  if (!fs.existsSync(file)) return null;
  let text: string;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch (error) {
    throw new Error(`Cannot read the module map at ${file}: ${(error as Error).message}`);
  }
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (error) {
    throw new Error(`The module map at ${file} is not valid JSON: ${(error as Error).message}`);
  }
  const problems = checkModuleMap(raw);
  if (problems.length > 0) {
    const lines = problems.map((problem) => `  ${problem.path}: ${problem.message}`);
    throw new Error(`The module map at ${file} is invalid:\n${lines.join('\n')}`);
  }
  return raw as ModuleMap;
}
