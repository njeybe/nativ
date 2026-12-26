import { isBuiltin } from 'node:module';
import { posix } from 'node:path';
import { createAliases, joinPath } from './aliases.js';
import { readModule, type ModuleExports, type ModuleRef } from './module-refs.js';
import { isScript, scriptText, type RuleFiles } from './rule-files.js';

export type ImportTarget = { kind: 'file'; path: string } | { kind: 'package'; name: string };
export interface ResolvedRef extends ModuleRef { target: ImportTarget }
export interface Trace { path: string[]; target: ImportTarget; typeOnly: boolean }
type Forbidden = (target: ImportTarget) => boolean;
export interface ImportGraph {
  refs(file: string): ResolvedRef[];
  resolve(from: string, spec: string): ImportTarget;
  trace(file: string, name: string, forbidden: Forbidden): Trace | null;
  /** Names a file exports, including those passed on by export *; line 1 is all the parser gives. */
  exportNames(file: string): string[];
}

export function targetLabel(target: ImportTarget): string {
  return target.kind === 'file' ? target.path : target.name;
}

const extensions = ['ts', 'tsx', 'mts', 'cts', 'js', 'jsx', 'mjs', 'cjs', 'vue', 'svelte', 'd.ts', 'd.mts', 'd.cts'];
const substitutions = new Map([
  ['.js', ['ts', 'tsx', 'd.ts']],
  ['.jsx', ['tsx', 'ts', 'd.ts']],
  ['.mjs', ['mts', 'd.mts']],
  ['.cjs', ['cts', 'd.cts']],
]);

function lookup(files: RuleFiles, path: string): string | undefined {
  if (files.has(path)) return path;
  const ext = posix.extname(path);
  for (const suffix of substitutions.get(ext) ?? []) {
    const candidate = path.slice(0, -ext.length) + '.' + suffix;
    if (files.has(candidate)) return candidate;
  }
  for (const base of [path, joinPath(path, 'index')]) {
    for (const suffix of extensions) {
      const candidate = base + '.' + suffix;
      if (files.has(candidate)) return candidate;
    }
  }
}

function pkg(name: string): ImportTarget {
  if (!name.startsWith('node:') && isBuiltin(name)) name = 'node:' + name;
  return { kind: 'package', name };
}

function resolver(files: RuleFiles) {
  const aliases = createAliases(files);
  const cache = new Map<string, ImportTarget>();

  function mapped(paths: string[]): ImportTarget | undefined {
    for (const path of paths) {
      const dependency = path.match(/(?:^|\/)node_modules\/(.+)$/);
      if (dependency) return pkg(dependency[1]);
      const match = lookup(files, path);
      if (match) return { kind: 'file', path: match };
    }
  }

  function find(dir: string, spec: string): ImportTarget {
    if (/^\.\.?(?:\/|$)/.test(spec)) {
      const path = joinPath(dir, spec);
      return { kind: 'file', path: lookup(files, path) ?? path };
    }
    if (spec.startsWith('#')) {
      const target = aliases.importsTarget(dir, spec);
      if (target && 'pkg' in target) return pkg(target.pkg);
      if (target) return mapped([target.file]) ?? { kind: 'file', path: target.file };
    }
    const match = aliases.pathTargets(dir, spec);
    if (match?.paths.length) {
      const target = mapped(match.paths);
      if (target) return target;
      if (!match.catchAll) return { kind: 'file', path: match.paths[0] };
    }
    const base = aliases.forDir(dir)?.baseUrl;
    if (base != null) {
      const path = lookup(files, joinPath(base, spec));
      if (path) return { kind: 'file', path };
    }
    return pkg(spec);
  }

  return (from: string, spec: string): ImportTarget => {
    const dir = joinPath('', posix.dirname(from));
    const clean = spec.split('?')[0];
    const key = dir + '\0' + clean;
    const cached = cache.get(key);
    if (cached) return cached;
    const target = find(dir, clean);
    cache.set(key, target);
    return target;
  };
}

interface Loaded { refs: ResolvedRef[]; exports: ModuleExports }
// A package behind export * is only a fallback until a project file confirms the name.
interface Result { confirmed: boolean; hit: Trace | null }
const absent: Result = { confirmed: false, hit: null };
const declared: Result = { confirmed: true, hit: null };

export function createGraph(files: RuleFiles): ImportGraph {
  const resolve = resolver(files);
  const modules = new Map<string, Loaded>();

  function load(file: string): Loaded {
    const cached = modules.get(file);
    if (cached) return cached;
    const text = isScript(file) ? files.read(file) : null;
    const parsed = readModule(scriptText(file, text ?? ''));
    const refs = parsed.refs.map((ref) => ({ ...ref, target: resolve(file, ref.spec) }));
    const result = { refs, exports: parsed.exports };
    modules.set(file, result);
    return result;
  }

  function trace(file: string, name: string, forbidden: Forbidden): Trace | null {
    const seen = new Set<string>();

    type Edge = { spec: string; name: string; typeOnly: boolean };
    function* visit(from: string, wanted: string): Generator<Edge, Result, Result> {
      const key = from + '\0' + wanted;
      if (seen.has(key)) return absent;
      seen.add(key);
      const exports = load(from).exports;
      if (wanted === '*') {
        for (const entry of exports.from.values()) {
          const result = yield entry;
          if (result.hit) return result;
        }
      } else {
        if (exports.own.has(wanted)) return declared;
        const entry = exports.from.get(wanted);
        if (entry) {
          const result = yield entry;
          return { confirmed: true, hit: result.hit };
        }
        if (wanted === 'default') return absent;
      }
      let fallback = absent;
      for (const star of exports.stars) {
        const result = yield { ...star, name: wanted };
        if (wanted !== '*' && result.confirmed) return result;
        if (result.hit && !fallback.hit) fallback = result;
      }
      return fallback;
    }

    // Each suspended iterator remembers which exports to consider after a child returns.
    const stack = [{ from: file, iterator: visit(file, name), typeOnly: false }];
    let result = absent;
    while (stack.length) {
      const frame = stack[stack.length - 1];
      const step = frame.iterator.next(result);
      if (step.done) {
        stack.pop();
        result = step.value;
        if (result.hit) {
          result.hit.path.push(frame.from);
          result.hit.typeOnly ||= frame.typeOnly;
        }
        continue;
      }

      const edge = step.value;
      const target = resolve(frame.from, edge.spec);
      if (forbidden(target)) {
        const hit = { path: [targetLabel(target)], target, typeOnly: edge.typeOnly };
        result = { confirmed: target.kind === 'file', hit };
      } else if (target.kind === 'package') {
        result = absent;
      } else {
        stack.push({ from: target.path, iterator: visit(target.path, edge.name), typeOnly: edge.typeOnly });
      }
    }
    result.hit?.path.reverse();
    return result.hit;
  }

  function exportNames(file: string): string[] {
    const names = new Set<string>();
    const seen = new Set<string>();
    // export * never passes on a default export, so default counts only for the file itself
    function collect(current: string, viaStar: boolean) {
      if (seen.has(current)) return;
      seen.add(current);
      const { exports } = load(current);
      for (const name of [...exports.own, ...exports.from.keys()]) {
        if (!viaStar || name !== 'default') names.add(name);
      }
      for (const star of exports.stars) {
        const target = resolve(current, star.spec);
        if (target.kind === 'file') collect(target.path, true);
      }
    }
    collect(file, false);
    return [...names];
  }

  return { refs: (file) => load(file).refs, resolve, trace, exportNames };
}
