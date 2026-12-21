// Import aliases: tsconfig and jsconfig paths, baseUrl, extends and references, and package.json imports.
import path from 'node:path';
import { blankComments, skipString } from '../contract-drift/source-text.js';
import type { RuleFiles } from './rule-files.js';

export interface AliasConfig {
  /** The baseUrl in effect, project-relative; null when none is set. */
  baseUrl: string | null;
  /** Patterns with their targets already made project-relative. */
  paths: { pattern: string; targets: string[] }[];
}

export type ImportsTarget = { file: string } | { pkg: string };

interface PathMatch { paths: string[]; catchAll: boolean }

export interface Aliases {
  /** The nearest tsconfig or jsconfig that sets paths or baseUrl for a folder. */
  forDir(dir: string): AliasConfig | null;
  /** Project paths a `paths` alias maps the spec to; null when no pattern matches. */
  pathTargets(dir: string, spec: string): PathMatch | null;
  /** What `imports` in the nearest package.json maps a `#name` to; null when nothing does. */
  importsTarget(dir: string, spec: string): ImportsTarget | null;
}

interface Merged {
  dir: string;
  baseUrl: string | null;
  paths: Record<string, string[]> | null;
  pathsDir: string;
  references: string[];
}

const CONFIG_NAMES = ['tsconfig.json', 'jsconfig.json'];

export function joinPath(dir: string, rel: string): string {
  const joined = path.posix.join(dir || '.', rel);
  return joined === '.' ? '' : joined.replace(/\/$/, '');
}

function parentDir(dir: string): string {
  const parent = path.posix.dirname(dir);
  return parent === '.' || parent === dir ? '' : parent;
}

function dropTrailingCommas(text: string): string {
  let out = '';
  let i = 0;
  while (i < text.length) {
    const c = text[i];
    if (c === '"' || c === "'" || c === '`') {
      const end = skipString(text, i);
      out += text.slice(i, end);
      i = end;
      continue;
    }
    const closes = c === ',' && /^\s*[}\]]/.test(text.slice(i + 1));
    if (!closes) out += c;
    i += 1;
  }
  return out;
}

function parseConfig(text: string): Record<string, unknown> | null {
  try {
    const parsed: unknown = JSON.parse(dropTrailingCommas(blankComments(text.replace(/^﻿/, ''))));
    return isObject(parsed) ? parsed : null;
  } catch {
    return null; // a config that cannot be parsed gives no aliases
  }
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function stringList(value: unknown): string[] {
  if (typeof value === 'string') return [value];
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is string => typeof item === 'string');
}

function readPaths(value: unknown): Record<string, string[]> | null {
  if (!isObject(value)) return null;
  const out: Record<string, string[]> = {};
  for (const [pattern, targets] of Object.entries(value)) out[pattern] = stringList(targets);
  return out;
}

/** The captured text when `spec` fits `pattern` (`*` allowed once), '' for an exact pattern, else null. */
export function matchPattern(pattern: string, spec: string): string | null {
  const star = pattern.indexOf('*');
  if (star === -1) return pattern === spec ? '' : null;
  const head = pattern.slice(0, star);
  const tail = pattern.slice(star + 1);
  if (spec.length < head.length + tail.length) return null;
  if (!spec.startsWith(head) || !spec.endsWith(tail)) return null;
  return spec.slice(head.length, spec.length - tail.length);
}

/** The key that matches with the longest part before `*`; an exact key beats any pattern. */
function bestKey(keys: string[], spec: string): { key: string; captured: string } | null {
  let best: { key: string; captured: string } | null = null;
  let bestLength = -1;
  for (const key of keys) {
    const captured = matchPattern(key, spec);
    if (captured === null) continue;
    const length = key.includes('*') ? key.indexOf('*') : Infinity;
    if (length <= bestLength) continue;
    best = { key, captured };
    bestLength = length;
  }
  return best;
}

function mappedTarget(value: unknown, captured: string): string | null {
  if (typeof value === 'string') return value.replace('*', captured);
  if (Array.isArray(value)) return value.map((v) => mappedTarget(v, captured)).find((v) => v !== null) ?? null;
  if (!isObject(value)) return null;
  for (const [condition, inner] of Object.entries(value)) {
    if (condition === 'types') continue;
    const found = mappedTarget(inner, captured);
    if (found !== null) return found;
  }
  return null;
}

export function createAliases(files: RuleFiles): Aliases {
  const parsed = new Map<string, Record<string, unknown> | null>();
  const configCache = new Map<string, AliasConfig | null>();
  const dirCache = new Map<string, AliasConfig | null>();
  const importsCache = new Map<string, { dir: string; map: Record<string, unknown> } | null>();

  function loadMerged(file: string, chain: Set<string>): Merged | null {
    if (chain.has(file)) return null;
    if (!parsed.has(file)) {
      const text = files.read(file);
      parsed.set(file, text === null ? null : parseConfig(text));
    }
    const json = parsed.get(file);
    if (!json) return null;
    const next = new Set(chain).add(file);
    const dir = parentDir(file);
    const merged: Merged = { dir, baseUrl: null, paths: null, pathsDir: dir, references: [] };
    for (const ext of stringList(json.extends)) {
      if (!ext.startsWith('./') && !ext.startsWith('../')) continue;
      const target = joinPath(dir, ext);
      const parent = loadMerged(target.endsWith('.json') ? target : `${target}.json`, next);
      if (parent === null) continue;
      merged.baseUrl = parent.baseUrl ?? merged.baseUrl;
      if (parent.paths === null) continue;
      merged.paths = parent.paths;
      merged.pathsDir = parent.pathsDir;
    }
    const options = isObject(json.compilerOptions) ? json.compilerOptions : {};
    if (typeof options.baseUrl === 'string') merged.baseUrl = joinPath(dir, options.baseUrl);
    const own = readPaths(options.paths);
    if (own !== null) {
      merged.paths = own;
      merged.pathsDir = dir;
    }
    if (Array.isArray(json.references)) {
      for (const ref of json.references) {
        if (isObject(ref) && typeof ref.path === 'string') merged.references.push(joinPath(dir, ref.path));
      }
    }
    return merged;
  }

  function toConfig(merged: Merged): AliasConfig {
    const base = merged.baseUrl ?? merged.pathsDir;
    const paths = Object.entries(merged.paths ?? {}).map(([pattern, targets]) => ({
      pattern,
      targets: targets.map((target) => joinPath(base, target)),
    }));
    return { baseUrl: merged.baseUrl, paths };
  }

  function readConfig(file: string, chain: Set<string>): AliasConfig | null {
    const merged = loadMerged(file, chain);
    if (merged === null) return null;
    if (merged.paths === null) {
      const next = new Set(chain).add(file);
      for (const ref of merged.references) {
        const refFile = ref.endsWith('.json') ? ref : joinPath(ref, 'tsconfig.json');
        const referenced = readConfig(refFile, next);
        if (referenced !== null && referenced.paths.length > 0) return referenced;
      }
    }
    return toConfig(merged);
  }

  function configAt(file: string): AliasConfig | null {
    if (!configCache.has(file)) configCache.set(file, readConfig(file, new Set()));
    return configCache.get(file) ?? null;
  }

  function findConfig(dir: string): AliasConfig | null {
    for (const name of CONFIG_NAMES) {
      const file = joinPath(dir, name);
      if (!files.has(file)) continue;
      const config = configAt(file);
      if (config !== null && (config.baseUrl !== null || config.paths.length > 0)) return config;
    }
    return dir === '' ? null : findConfig(parentDir(dir));
  }

  function forDir(dir: string): AliasConfig | null {
    if (!dirCache.has(dir)) dirCache.set(dir, findConfig(dir));
    return dirCache.get(dir) ?? null;
  }

  function pathTargets(dir: string, spec: string): PathMatch | null {
    const config = forDir(dir);
    if (config === null) return null;
    const hit = bestKey(config.paths.map((p) => p.pattern), spec);
    if (hit === null) return null;
    const entry = config.paths.find((p) => p.pattern === hit.key);
    const paths = (entry?.targets ?? []).map((target) => target.replace('*', hit.captured));
    return { paths, catchAll: hit.key === '*' };
  }

  function findImports(dir: string): { dir: string; map: Record<string, unknown> } | null {
    if (!importsCache.has(dir)) importsCache.set(dir, readImports(dir));
    return importsCache.get(dir) ?? null;
  }

  function readImports(dir: string): { dir: string; map: Record<string, unknown> } | null {
    const file = joinPath(dir, 'package.json');
    const text = files.has(file) ? files.read(file) : null;
    const map = text === null ? null : packageImports(text);
    if (map !== null) return { dir, map };
    return dir === '' ? null : findImports(parentDir(dir));
  }

  function importsTarget(dir: string, spec: string): ImportsTarget | null {
    const found = findImports(dir);
    if (found === null) return null;
    const hit = bestKey(Object.keys(found.map), spec);
    if (hit === null) return null;
    const target = mappedTarget(found.map[hit.key], hit.captured);
    if (target === null) return null;
    if (target.startsWith('./') || target.startsWith('../')) return { file: joinPath(found.dir, target) };
    return { pkg: target };
  }

  return { forDir, pathTargets, importsTarget };
}

function packageImports(text: string): Record<string, unknown> | null {
  try {
    const json: unknown = JSON.parse(text);
    return isObject(json) && isObject(json.imports) ? json.imports : null;
  } catch {
    return null; // a package.json that cannot be parsed has no imports to follow
  }
}
