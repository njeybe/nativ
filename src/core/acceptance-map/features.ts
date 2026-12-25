import type { Feature, FeatureMap } from '../../modules/state/index.js';

export const FEATURE_LIMITS = { maxFeatures: 100, maxCode: 20, maxIdLength: 40 };

const ID_PATTERN = /^[a-z0-9-]+$/;
const ROUTE_PATTERN = /^[A-Z]+ \/\S*$/;
const MAP_FIELDS = ['version', 'approvedAt', 'approvedBy', 'features'];
const FEATURE_FIELDS = ['title', 'code', 'reach'];
const REACH_FIELDS: Record<string, string[]> = {
  web: ['kind', 'path'],
  api: ['kind', 'route'],
  cli: ['kind', 'command'],
};

export interface FeatureProblem {
  path: string;
  message: string;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function unknownFields(value: Record<string, unknown>, allowed: string[], path: string): FeatureProblem[] {
  return Object.keys(value)
    .filter((key) => !allowed.includes(key))
    .map((key) => ({ path: `${path}.${key}`, message: 'unknown field' }));
}

function isSafePath(entry: string): boolean {
  if (entry.trim() === '' || entry.startsWith('/') || /^[A-Za-z]:/.test(entry)) return false;
  return !entry.replace(/\\/g, '/').split('/').includes('..');
}

function codeProblems(code: unknown, path: string): FeatureProblem[] {
  if (!Array.isArray(code) || code.length === 0) {
    return [{ path, message: 'needs 1 to 20 relative paths' }];
  }
  const problems: FeatureProblem[] = [];
  if (code.length > FEATURE_LIMITS.maxCode) problems.push({ path, message: 'has more than 20 paths' });
  code.forEach((entry, i) => {
    if (typeof entry !== 'string' || !isSafePath(entry)) {
      problems.push({ path: `${path}[${i}]`, message: 'must be a relative path without ..' });
    }
  });
  return problems;
}

function reachProblems(reach: unknown, path: string): FeatureProblem[] {
  if (!isObject(reach)) return [{ path, message: 'must be an object' }];
  const kind = String(reach.kind);
  const allowed = REACH_FIELDS[kind];
  if (!allowed) return [{ path: `${path}.kind`, message: 'must be web, api or cli' }];
  const problems = unknownFields(reach, allowed, path);
  const field = allowed[1];
  const value = reach[field];
  if (typeof value !== 'string' || value.trim() === '') {
    problems.push({ path: `${path}.${field}`, message: 'is required' });
    return problems;
  }
  if (kind === 'web' && !value.startsWith('/')) {
    problems.push({ path: `${path}.path`, message: 'must start with /' });
  }
  if (kind === 'api' && !ROUTE_PATTERN.test(value)) {
    problems.push({ path: `${path}.route`, message: 'must be METHOD /path' });
  }
  return problems;
}

function featureProblems(id: string, feature: unknown, path: string): FeatureProblem[] {
  const problems: FeatureProblem[] = [];
  if (!ID_PATTERN.test(id) || id.length > FEATURE_LIMITS.maxIdLength) {
    problems.push({ path, message: 'id must be lower-case letters, digits and dashes, at most 40' });
  }
  if (!isObject(feature)) return [...problems, { path, message: 'must be an object' }];
  problems.push(...unknownFields(feature, FEATURE_FIELDS, path));
  if (feature.title !== undefined && typeof feature.title !== 'string') {
    problems.push({ path: `${path}.title`, message: 'must be a string' });
  }
  problems.push(...codeProblems(feature.code, `${path}.code`));
  problems.push(...reachProblems(feature.reach, `${path}.reach`));
  return problems;
}

/** Every problem of a feature map with its path; an empty list means valid. */
export function checkFeatureMap(map: unknown): FeatureProblem[] {
  if (!isObject(map)) return [{ path: 'featureMap', message: 'must be an object' }];
  const problems = unknownFields(map, MAP_FIELDS, 'featureMap');
  if (map.version !== 1) problems.push({ path: 'featureMap.version', message: 'must be 1' });
  if (!isObject(map.features)) {
    return [...problems, { path: 'featureMap.features', message: 'must be an object' }];
  }
  const ids = Object.keys(map.features);
  if (ids.length > FEATURE_LIMITS.maxFeatures) {
    problems.push({ path: 'featureMap.features', message: 'has more than 100 features' });
  }
  for (const id of ids) {
    problems.push(...featureProblems(id, map.features[id], `featureMap.features.${id}`));
  }
  return problems;
}

function featureChanges(id: string, old: Feature, now: Feature | undefined): string[] {
  if (!now) return [`feature ${id}: the feature was removed`];
  const kept = new Set(now.code);
  const reasons = old.code
    .filter((p) => !kept.has(p))
    .map((p) => `feature ${id}: the code path "${p}" was removed`);
  if (JSON.stringify(old.reach) !== JSON.stringify(now.reach)) {
    reasons.push(`feature ${id}: the reach changed`);
  }
  return reasons;
}

/** Reasons a new map is weaker than the old one; adding features or paths is not listed. */
export function loosensFeatureMap(before: FeatureMap | undefined, after: FeatureMap | undefined): string[] {
  if (!before) return [];
  return Object.entries(before.features).flatMap(([id, old]) => {
    return featureChanges(id, old, after?.features[id]);
  });
}
