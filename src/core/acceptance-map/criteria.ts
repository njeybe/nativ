import { createHash } from 'node:crypto';
import {
  PROPERTY_RUNS_MAX, type CheckKind, type FeatureMap, type MasterPlanTask,
} from '../../modules/state/index.js';

export const MAP_LIMITS = { maxChecks: 20, maxCriteria: 50 } as const;

export const CHECK_KINDS: readonly CheckKind[] = [
  'unit', 'integration', 'static-config', 'docs', 'probe', 'journey', 'property',
];
const REPORT_FORMATS = ['junit', 'tap'];
const REPORT_REQUIRED: readonly string[] = ['unit', 'integration', 'journey', 'property'];
const PROPERTY_TOOL_MAX = 40;
const JOURNEY_DRIVERS = ['web', 'api', 'cli'];
const LEADING_ID = /^([A-Z]+-\d+)\s*[:.)-]\s*(.*)$/s;

export interface Criterion {
  id: string;
  text: string;
}

export function parseCriterion(text: string): Criterion {
  const trimmed = text.trim();
  const match = LEADING_ID.exec(trimmed);
  if (match) return { id: match[1], text: match[2].trim() };
  const collapsed = trimmed.replace(/\s+/g, ' ');
  const hash = createHash('sha256').update(collapsed).digest('hex').slice(0, 6);
  return { id: `AC-${hash}`, text: trimmed };
}

export function criterionId(text: string): string {
  return parseCriterion(text).id;
}

export function taskCriteria(task: Pick<MasterPlanTask, 'acceptanceCriteria'>): Criterion[] {
  return (task.acceptanceCriteria ?? []).map(parseCriterion);
}

export function kindSatisfies(checkKind: string, wanted: string): boolean {
  if (checkKind === wanted) return true;
  if (checkKind === 'property') return wanted === 'unit';
  if (checkKind === 'journey') return wanted === 'integration' || wanted === 'unit';
  return checkKind === 'integration' && wanted === 'unit';
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function badPath(value: unknown): boolean {
  if (typeof value !== 'string' || !value.trim()) return true;
  if (value.startsWith('/') || value.startsWith('\\') || /^[A-Za-z]:/.test(value)) return true;
  return value.split(/[\\/]/).includes('..');
}

function checkReport(prefix: string, report: unknown, problems: string[]): void {
  if (!isObject(report) || !REPORT_FORMATS.includes(report.format as string)) {
    problems.push(`${prefix}.report.format: must be junit or tap`);
    return;
  }
  if (report.format === 'junit' && report.path === undefined) {
    problems.push(`${prefix}.report.path: a junit report needs a path`);
  }
  if (report.path !== undefined && badPath(report.path)) {
    problems.push(`${prefix}.report.path: must be a relative path without ..`);
  }
}

function checkJourney(
  prefix: string, journey: unknown, features: FeatureMap | undefined, problems: string[],
): void {
  if (!isObject(journey)) {
    problems.push(`${prefix}.journey: a journey check needs a journey with feature and driver`);
    return;
  }
  if (!JOURNEY_DRIVERS.includes(journey.driver as string)) {
    problems.push(`${prefix}.journey.driver: must be ${JOURNEY_DRIVERS.join(', ')}`);
  }
  const feature = journey.feature;
  if (typeof feature !== 'string' || !feature.trim()) {
    problems.push(`${prefix}.journey.feature: must name a feature`);
    return;
  }
  if (!features) {
    problems.push(`${prefix}.journey.feature: the plan has no feature map, so "${feature}" is unknown`);
    return;
  }
  if (!Object.hasOwn(features.features, feature)) {
    problems.push(`${prefix}.journey.feature: "${feature}" is not in the feature map`);
  }
}

function checkDefinition(
  name: string, check: unknown, features: FeatureMap | undefined, problems: string[],
): void {
  const prefix = `acceptanceMap.checks.${name}`;
  if (!isObject(check)) {
    problems.push(`${prefix}: must be an object`);
    return;
  }
  if (typeof check.run !== 'string' || !check.run.trim()) problems.push(`${prefix}.run: must not be empty`);
  const kind = check.kind as string;
  if (!CHECK_KINDS.includes(kind as CheckKind)) {
    problems.push(`${prefix}.kind: unknown kind, use ${CHECK_KINDS.join(', ')}`);
  }
  if (kind === 'journey') checkJourney(prefix, check.journey, features, problems);
  if (check.property !== undefined) checkProperty(prefix, kind, check.property, problems);
  if (check.report !== undefined) checkReport(prefix, check.report, problems);
  if (check.report === undefined && REPORT_REQUIRED.includes(kind)) {
    problems.push(`${prefix}.report: a ${kind} check needs a report`);
  }
  if (check.files !== undefined) {
    const files = check.files;
    const valid = Array.isArray(files) && files.every((f) => !badPath(f));
    if (!valid) problems.push(`${prefix}.files: must be relative paths without ..`);
  }
  if (check.seed !== undefined && typeof check.seed !== 'boolean') {
    problems.push(`${prefix}.seed: must be true or false`);
  }
}

function isRunCount(value: unknown): boolean {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= PROPERTY_RUNS_MAX;
}

function isToolName(value: unknown): boolean {
  return typeof value === 'string' && value.trim() !== '' && value.length <= PROPERTY_TOOL_MAX;
}

function checkProperty(prefix: string, kind: unknown, property: unknown, problems: string[]): void {
  if (kind !== 'property') {
    problems.push(`${prefix}.property: only a property check can have property settings`);
    return;
  }
  if (!isObject(property)) {
    problems.push(`${prefix}.property: must be an object with tool and runs`);
    return;
  }
  if (property.tool !== undefined && !isToolName(property.tool)) {
    problems.push(`${prefix}.property.tool: must be a non-empty text of at most ${PROPERTY_TOOL_MAX} characters`);
  }
  if (property.runs !== undefined && !isRunCount(property.runs)) {
    problems.push(`${prefix}.property.runs: must be a whole number from 1 to ${PROPERTY_RUNS_MAX}`);
  }
}

function checkTests(prefix: string, tests: unknown, problems: string[]): void {
  const valid = Array.isArray(tests) && tests.length > 0
    && tests.every((t) => typeof t === 'string' && t.trim());
  if (!valid) problems.push(`${prefix}.tests: must be a non-empty list of non-empty texts`);
}

function checkEntry(prefix: string, entry: unknown, checks: Record<string, unknown>, problems: string[]): void {
  if (!isObject(entry)) {
    problems.push(`${prefix}: must be an object`);
    return;
  }
  const name = entry.check;
  const known = typeof name === 'string' && Object.hasOwn(checks, name);
  if (!known) problems.push(`${prefix}.check: unknown check "${String(name)}"`);
  if (entry.tests !== undefined) {
    checkTests(prefix, entry.tests, problems);
    const target = known ? checks[name as string] : undefined;
    if (isObject(target) && target.report === undefined) {
      problems.push(`${prefix}.tests: check "${String(name)}" has no report to match tests in`);
    }
  }
  if (entry.regression !== undefined && typeof entry.regression !== 'boolean') {
    problems.push(`${prefix}.regression: must be true or false`);
  }
}

function checkRequirement(
  id: string, req: unknown, checks: Record<string, unknown>, ids: Set<string>, problems: string[],
): void {
  const prefix = `acceptanceMap.criteria.${id}`;
  if (!ids.has(id)) problems.push(`${prefix}: no criterion has this id`);
  if (!isObject(req)) {
    problems.push(`${prefix}: must be an object`);
    return;
  }
  if (req.evidence !== undefined && req.review !== undefined) {
    problems.push(`${prefix}: has both evidence and review, use one`);
  }
  if (req.review !== undefined && (typeof req.review !== 'string' || !req.review.trim())) {
    problems.push(`${prefix}.review: must not be empty`);
  }
  if (req.evidence !== undefined) {
    if (!Array.isArray(req.evidence) || req.evidence.length === 0) {
      problems.push(`${prefix}.evidence: must be a non-empty list`);
    } else {
      req.evidence.forEach((e, i) => checkEntry(`${prefix}.evidence[${i}]`, e, checks, problems));
    }
  }
  if (req.tests !== undefined) checkTests(prefix, req.tests, problems);
  if (req.kind !== undefined && !CHECK_KINDS.includes(req.kind as CheckKind)) {
    problems.push(`${prefix}.kind: unknown kind, use ${CHECK_KINDS.join(', ')}`);
  }
}

function duplicateIds(task: Pick<MasterPlanTask, 'acceptanceCriteria'>, problems: string[]): void {
  const seen = new Set<string>();
  for (const { id } of taskCriteria(task)) {
    if (seen.has(id)) problems.push(`acceptanceCriteria: id ${id} is used by more than one criterion`);
    seen.add(id);
  }
}

export function checkAcceptanceMap(
  task: Pick<MasterPlanTask, 'acceptanceCriteria' | 'acceptanceMap'>, features?: FeatureMap,
): string[] {
  const map: unknown = task.acceptanceMap;
  if (map === undefined) return [];
  if (!isObject(map) || !isObject(map.checks) || !isObject(map.criteria)) {
    return ['acceptanceMap: must be an object with checks and criteria objects'];
  }
  const problems: string[] = [];
  duplicateIds(task, problems);
  const checkNames = Object.keys(map.checks);
  const criteriaIds = Object.keys(map.criteria);
  if (checkNames.length > MAP_LIMITS.maxChecks) {
    problems.push(`acceptanceMap.checks: more than ${MAP_LIMITS.maxChecks} checks`);
  }
  if (criteriaIds.length > MAP_LIMITS.maxCriteria) {
    problems.push(`acceptanceMap.criteria: more than ${MAP_LIMITS.maxCriteria} criteria`);
  }
  for (const name of checkNames) checkDefinition(name, map.checks[name], features, problems);
  const ids = new Set(taskCriteria(task).map((c) => c.id));
  for (const id of criteriaIds) checkRequirement(id, map.criteria[id], map.checks, ids, problems);
  return problems;
}
