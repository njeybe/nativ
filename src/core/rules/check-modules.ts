import path from 'node:path';
import { isEntry, moduleOf, overlaps, type ModuleMap } from './module-map.js';
import type { ImportGraph, ImportTarget } from './import-graph.js';
import type { RuleFiles } from './rule-files.js';
import type { CheckInput, RuleCheck, RuleHit } from './rule-types.js';

/** Where an import lands: the module that owns it, and the file when it names one. */
export interface Destination {
  module: string | null;
  label: string;
  file?: string;
}

export interface ModuleContext {
  map: ModuleMap;
  graph: ImportGraph;
  /** Workspace package name to its folder, from every package.json below the root. */
  workspaces: Map<string, string>;
}

interface Problem {
  what: string;
  message: string;
}

interface Edge {
  file: string;
  line: number;
  text: string;
}

export function listNames(names: string[]): string {
  const last = names[names.length - 1];
  return names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${last}` : last;
}

/** The module that owns a file alone; null when none or several own it. */
export function soleOwner(map: ModuleMap, file: string): string | null {
  if (overlaps(map, [file]).length > 0) return null;
  return moduleOf(map, file);
}

function packageBase(name: string): string {
  const parts = name.split('/');
  return name.startsWith('@') ? parts.slice(0, 2).join('/') : parts[0];
}

function workspaceName(text: string | null): string | null {
  if (text === null) return null;
  try {
    const json: { name?: unknown } | null = JSON.parse(text);
    return typeof json?.name === 'string' ? json.name : null;
  } catch {
    return null; // a package.json that cannot be parsed names no workspace
  }
}

export function workspaceDirs(source: RuleFiles): Map<string, string> {
  const dirs = new Map<string, string>();
  for (const file of source.list) {
    const dir = path.posix.dirname(file);
    if (path.posix.basename(file) !== 'package.json' || dir === '.') continue;
    if (file.includes('node_modules/')) continue;
    const name = workspaceName(source.read(file));
    if (name !== null) dirs.set(name, dir);
  }
  return dirs;
}

/** Where an import lands; a workspace package is followed into its own folder. */
export function destinationOf(ctx: ModuleContext, target: ImportTarget): Destination | null {
  if (target.kind === 'file') {
    return { module: moduleOf(ctx.map, target.path), label: target.path, file: target.path };
  }
  const base = packageBase(target.name);
  const dir = ctx.workspaces.get(base);
  if (dir === undefined) return null;
  const sub = target.name.slice(base.length);
  if (sub === '') return { module: moduleOf(ctx.map, `${dir}/package.json`), label: base };
  const inner = ctx.graph.resolve(`${dir}/index.ts`, `.${sub}`);
  if (inner.kind !== 'file') return null;
  return { module: moduleOf(ctx.map, inner.path), label: inner.path, file: inner.path };
}

function packageProblem(map: ModuleMap, owner: string, target: ImportTarget): Problem | null {
  if (target.kind !== 'package' || map.packages === undefined) return null;
  const name = packageBase(target.name);
  const allowed = Object.hasOwn(map.packages, name) ? map.packages[name] : undefined;
  if (allowed === undefined || allowed.includes(owner)) return null;
  return { what: name, message: `module ${owner} may not import ${name}` };
}

// One import can break both rules: a module it may not reach and an entry it skips.
function refProblems(ctx: ModuleContext, owner: string, target: ImportTarget): Problem[] {
  const dest = destinationOf(ctx, target);
  if (dest === null) return optional(packageProblem(ctx.map, owner, target));
  if (dest.module === null || dest.module === owner) return [];
  const problems: Problem[] = [];
  const { mayImport } = ctx.map.modules[owner];
  if (mayImport !== '*' && !mayImport.includes(dest.module)) {
    problems.push({
      what: `${owner} -> ${dest.module}: ${dest.label}`,
      message: `module ${owner} may not import module ${dest.module}`,
    });
  }
  const entry = ctx.map.modules[dest.module].entry;
  if (dest.file !== undefined && entry !== undefined && !isEntry(entry, dest.file)) {
    problems.push({
      what: dest.label,
      message: `imports ${dest.file}, which is inside module ${dest.module}; `
        + `its entry is ${entry.join(', ')}`,
    });
  }
  return problems;
}

function optional(problem: Problem | null): Problem[] {
  return problem === null ? [] : [problem];
}

function moduleEdges(ctx: ModuleContext, scope: string[]): Map<string, Map<string, Edge>> {
  const edges = new Map<string, Map<string, Edge>>();
  for (const file of [...scope].sort()) {
    const owner = soleOwner(ctx.map, file);
    if (owner === null) continue;
    for (const ref of ctx.graph.refs(file)) {
      const dest = destinationOf(ctx, ref.target);
      if (!dest || dest.module === null || dest.module === owner) continue;
      const out = edges.get(owner) ?? new Map<string, Edge>();
      if (!out.has(dest.module)) out.set(dest.module, { file, line: ref.line, text: ref.text });
      edges.set(owner, out);
    }
  }
  return edges;
}

// Breadth-first search for a route from `from` to `to`, using only modules at or above `floor`.
function routeBack(edges: Map<string, Map<string, Edge>>, from: string, to: string, floor: string) {
  const prev = new Map<string, string>();
  const seen = new Set([from]);
  const queue = [from];
  for (const node of queue) {
    for (const next of edges.get(node)?.keys() ?? []) {
      if (seen.has(next) || next < floor) continue;
      seen.add(next);
      prev.set(next, node);
      if (next === to) return unwind(prev, from, to);
      queue.push(next);
    }
  }
  return null;
}

function unwind(prev: Map<string, string>, from: string, to: string): string[] {
  const route = [to];
  while (route[0] !== from) route.unshift(prev.get(route[0])!);
  return route;
}

// One hit per cycle, at the first file of its smallest module that imports the next module.
function cycleHits(ctx: ModuleContext, input: CheckInput): RuleHit[] {
  const edges = moduleEdges(ctx, input.scope);
  const hits: RuleHit[] = [];
  for (const start of [...edges.keys()].sort()) {
    for (const next of [...edges.get(start)!.keys()].sort()) {
      if (next < start) continue;
      const back = routeBack(edges, next, start, start);
      if (back === null) continue;
      const cycle = [start, ...back];
      const edge = edges.get(start)!.get(next)!;
      if (!input.files.includes(edge.file)) continue;
      const what = cycle.join(' -> ');
      hits.push({
        file: edge.file, line: edge.line, text: edge.text, what,
        message: `modules form a cycle: ${what}`, path: cycle,
      });
    }
  }
  return hits;
}

function ownershipHit(file: string, message: string): RuleHit {
  return { file, line: 1, text: file, what: message, message };
}

function importHits(ctx: ModuleContext, file: string, owner: string): RuleHit[] {
  return ctx.graph.refs(file).flatMap((ref) => {
    return refProblems(ctx, owner, ref.target).map((problem) => {
      return { file, line: ref.line, text: ref.text, what: problem.what, message: problem.message };
    });
  });
}

export const checkModules: RuleCheck = (input) => {
  if (!input.map) return [];
  const ctx: ModuleContext = {
    map: input.map, graph: input.graph, workspaces: workspaceDirs(input.source),
  };
  const hits: RuleHit[] = [];
  for (const file of input.files) {
    const [overlap] = overlaps(input.map, [file]);
    if (overlap) {
      hits.push(ownershipHit(file, `modules ${listNames(overlap.modules)} both own this file`));
      continue;
    }
    const owner = moduleOf(input.map, file);
    if (owner === null) {
      hits.push(ownershipHit(file, 'no module owns this file'));
      continue;
    }
    hits.push(...importHits(ctx, file, owner));
  }
  return [...hits, ...cycleHits(ctx, input)];
};
