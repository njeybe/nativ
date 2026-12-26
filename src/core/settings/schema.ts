import {
  CHANGE_KINDS, PROPERTY_RUNS_MAX, rolesOfKind, type ChangeKind,
} from '../../modules/state/index.js';
import { PART_IDS, isPartId } from '../../modules/settings/parts.js';

export type SettingsRole =
  'architect' | 'pm' | 'worker' | 'verifier' | 'explorer' | 'documenter' | 'researcher' | 'triage';
export const ROLES = rolesOfKind('harness') as readonly SettingsRole[];
export const EFFORTS = ['low', 'medium', 'high', 'max'] as const;
export type Effort = (typeof EFFORTS)[number];

export interface RoleSetting {
  provider: string;
  model: string | null;
  effort: Effort | null;
}

export interface Settings {
  roles: Record<SettingsRole, RoleSetting>;
  routing: { allowStrongerModel: boolean; auto: boolean };
  limits: { cooldownMinutes: Record<string, number> };
  queue: { concurrency: number };
  checks: {
    timeoutSeconds: number; fullSuiteGateSeconds: number; archiveSuiteMinutes: number;
    project: string[];
  };
  review: { timeoutSeconds: number };
  evals: { judgeEachTask: boolean };
  release: { breakingCheck: string | null };
  benchmarks: { minRate: number; fewTasks: number; targets: Record<string, number> };
  activity: { retainDays: number; retainMegabytes: number };
  parts: string[];
  studio: { home: { tiles: string[] | null; density: 'comfortable' | 'compact' } };
  acceptance: { mode: AcceptanceMode; policy: PolicyRule[]; propertyMinRuns: number };
  journeys: JourneySettings;
}

export const JOURNEY_DRIVERS = ['web', 'api'] as const;
export type JourneyDriverName = (typeof JOURNEY_DRIVERS)[number];

export interface JourneyDriverSetting {
  start?: string;
  health?: string;
  readyMs: number;
}

export interface JourneyLimits {
  screenshotBytes: number;
  recordingBytes: number;
  logBytes: number;
  totalBytes: number;
}

export interface JourneySettings {
  drivers: Partial<Record<JourneyDriverName, JourneyDriverSetting>>;
  limits: JourneyLimits;
}

const JOURNEY_READY_MS = 30000;
const JOURNEY_MAX_BYTES = 1073741824;

export const ACCEPTANCE_MODES = ['warn', 'block', 'off'] as const;
export type AcceptanceMode = (typeof ACCEPTANCE_MODES)[number];
const PROPERTY_MIN_RUNS_DEFAULT = 100;

/** Weakest to strongest: a check at or above a kind can prove it. */
export const POLICY_KINDS = ['docs', 'static-config', 'unit', 'integration', 'probe'] as const;
export type PolicyKind = (typeof POLICY_KINDS)[number];
export const POLICY_MODES = ['warn', 'block'] as const;

export interface PolicyRequire {
  kind?: PolicyKind;
  review?: boolean;
  regression?: boolean;
  mode?: (typeof POLICY_MODES)[number];
}

export interface PolicyRule {
  name: string;
  files?: string[];
  changeKind?: ChangeKind;
  require: PolicyRequire;
}

const DEFAULT_ROLE: RoleSetting = { provider: 'claude-cli', model: null, effort: null };

function defaultRoles(): Record<SettingsRole, RoleSetting> {
  const roles = {} as Record<SettingsRole, RoleSetting>;
  for (const role of ROLES) roles[role] = { ...DEFAULT_ROLE };
  return roles;
}

export const SETTINGS_DEFAULTS: Settings = {
  roles: defaultRoles(),
  routing: { allowStrongerModel: false, auto: false },
  limits: { cooldownMinutes: { default: 20 } },
  queue: { concurrency: 2 },
  checks: { timeoutSeconds: 120, fullSuiteGateSeconds: 900, archiveSuiteMinutes: 30, project: [] },
  review: { timeoutSeconds: 120 },
  evals: { judgeEachTask: false },
  release: { breakingCheck: null },
  benchmarks: {
    minRate: 5,
    fewTasks: 10,
    targets: { firstTryRate: 0.8, fixAttempts: 1.5, minutesToVerified: 12, scopeViolations: 0 },
  },
  activity: { retainDays: 14, retainMegabytes: 100 },
  parts: [...PART_IDS],
  studio: { home: { tiles: null, density: 'comfortable' } },
  acceptance: { mode: 'warn', policy: [], propertyMinRuns: PROPERTY_MIN_RUNS_DEFAULT },
  journeys: {
    drivers: {},
    limits: {
      screenshotBytes: 2097152,
      recordingBytes: 10485760,
      logBytes: 524288,
      totalBytes: 26214400,
    },
  },
};

type Raw = Record<string, unknown>;

export function isRecord(value: unknown): value is Raw {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readInt(raw: Raw, field: string, key: string, min: number, max: number, dflt: number) {
  const value = raw[field];
  if (value === undefined) return dflt;
  if (!Number.isInteger(value) || (value as number) < min || (value as number) > max) {
    throw new Error(`Setting ${key} must be a whole number from ${min} to ${max}.`);
  }
  return value as number;
}

function readSection(root: Raw, name: string): Raw {
  const value = root[name];
  if (value === undefined) return {};
  if (!isRecord(value)) throw new Error(`Setting ${name} must be an object.`);
  return value;
}

function readRole(role: SettingsRole, raw: unknown, legacy: RoleSetting): RoleSetting {
  const key = `roles.${role}`;
  if (raw !== undefined && !isRecord(raw)) throw new Error(`Setting ${key} must be an object.`);
  const src = (raw ?? {}) as Raw;
  const provider = src.provider ?? legacy.provider;
  if (typeof provider !== 'string' || !provider) {
    throw new Error(`Setting ${key}.provider must be a provider id.`);
  }
  const model = src.model ?? legacy.model;
  if (model !== null && typeof model !== 'string') {
    throw new Error(`Setting ${key}.model must be a model id string.`);
  }
  const effort = src.effort ?? legacy.effort;
  if (effort !== null && !EFFORTS.includes(effort as Effort)) {
    throw new Error(`Setting ${key}.effort must be one of ${EFFORTS.join(', ')}.`);
  }
  return { provider, model, effort: effort as Effort | null };
}

// Old `providers` (role to provider) and `models` (provider to model) feed roles.*.
function legacyRole(root: Raw, role: SettingsRole): RoleSetting {
  const providers = isRecord(root.providers) ? root.providers : {};
  const models = isRecord(root.models) ? root.models : {};
  const provider = providers[role];
  const id = typeof provider === 'string' ? provider : DEFAULT_ROLE.provider;
  const model = models[id];
  return { provider: id, model: typeof model === 'string' ? model : null, effort: null };
}

function readCooldowns(limits: Raw): Record<string, number> {
  const raw = limits.cooldownMinutes;
  if (raw !== undefined && !isRecord(raw)) {
    throw new Error('Setting limits.cooldownMinutes must be an object.');
  }
  const out: Record<string, number> = { default: 20 };
  for (const [id, value] of Object.entries(raw ?? {})) {
    out[id] = readInt({ v: value }, 'v', `limits.cooldownMinutes.${id}`, 1, 600, 20);
  }
  return out;
}

function readTargets(bench: Raw): Record<string, number> {
  const targets = { ...SETTINGS_DEFAULTS.benchmarks.targets };
  const raw = bench.targets;
  if (raw !== undefined && !isRecord(raw)) {
    throw new Error('Setting benchmarks.targets must be an object.');
  }
  for (const [name, value] of Object.entries(raw ?? {})) {
    if (typeof value !== 'number' || value < 0) {
      throw new Error(`Setting benchmarks.targets.${name} must be a number of 0 or more.`);
    }
    targets[name] = value;
  }
  return targets;
}

function readBreakingCheck(root: Raw): string | null {
  const value = readSection(root, 'release').breakingCheck;
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string' || value.trim() === '') {
    throw new Error('Setting release.breakingCheck must be a command string.');
  }
  return value;
}

function readStudio(root: Raw): Settings['studio'] {
  const home = readSection(readSection(root, 'studio'), 'home');
  const tiles = home.tiles ?? null;
  const density = home.density ?? 'comfortable';
  if (tiles !== null && !(Array.isArray(tiles) && tiles.every((t) => typeof t === 'string'))) {
    throw new Error('Setting studio.home.tiles must be a list of tile names.');
  }
  if (density !== 'comfortable' && density !== 'compact') {
    throw new Error('Setting studio.home.density must be comfortable or compact.');
  }
  return { home: { tiles: tiles as string[] | null, density } };
}

function policyError(label: string, field: string, problem: string): Error {
  return new Error(`Setting acceptance.policy ${label}, field ${field}: ${problem}.`);
}

function badPattern(pattern: string): boolean {
  if (pattern.trim() === '' || /[{[!]/.test(pattern)) return true;
  if (/^([\\/]|[A-Za-z]:)/.test(pattern)) return true;
  return pattern.split(/[\\/]/).includes('..');
}

function readPolicyFiles(label: string, value: unknown): string[] {
  const ok = Array.isArray(value) && value.length > 0 && value.every((f) => typeof f === 'string');
  if (!ok) throw policyError(label, 'files', 'must be a non-empty list of file patterns');
  for (const pattern of value as string[]) {
    if (badPattern(pattern)) {
      const why = 'must be a relative pattern without {, [, ! or ..';
      throw policyError(label, 'files', `"${pattern}" ${why}`);
    }
  }
  return value as string[];
}

function readFlag(label: string, require: Raw, field: 'review' | 'regression'): boolean | undefined {
  const value = require[field];
  if (value === undefined) return undefined;
  if (typeof value !== 'boolean') throw policyError(label, `require.${field}`, 'must be true or false');
  return value;
}

function readRequire(label: string, raw: unknown): PolicyRequire {
  if (!isRecord(raw)) throw policyError(label, 'require', 'must be an object');
  const out: PolicyRequire = {};
  const { kind, mode } = raw;
  if (kind !== undefined) {
    if (!POLICY_KINDS.includes(kind as PolicyKind)) {
      throw policyError(label, 'require.kind', `must be one of ${POLICY_KINDS.join(', ')}`);
    }
    out.kind = kind as PolicyKind;
  }
  if (mode !== undefined) {
    if (!POLICY_MODES.includes(mode as (typeof POLICY_MODES)[number])) {
      throw policyError(label, 'require.mode', `must be one of ${POLICY_MODES.join(', ')}`);
    }
    out.mode = mode as PolicyRequire['mode'];
  }
  const review = readFlag(label, raw, 'review');
  const regression = readFlag(label, raw, 'regression');
  if (review !== undefined) out.review = review;
  if (regression !== undefined) out.regression = regression;
  return out;
}

function readPolicyRule(raw: unknown, index: number, seen: Set<string>): PolicyRule {
  const at = `entry ${index + 1}`;
  if (!isRecord(raw)) throw policyError(at, 'entry', 'must be an object');
  const name = raw.name;
  if (typeof name !== 'string' || name.trim() === '') {
    throw policyError(at, 'name', 'must be a non-empty string');
  }
  const label = `entry "${name}"`;
  if (seen.has(name)) throw policyError(label, 'name', 'is used twice');
  seen.add(name);
  if (raw.files === undefined && raw.changeKind === undefined) {
    throw policyError(label, 'files', 'needs files or changeKind');
  }
  const rule: PolicyRule = { name, require: readRequire(label, raw.require) };
  if (raw.files !== undefined) rule.files = readPolicyFiles(label, raw.files);
  if (raw.changeKind !== undefined) {
    if (!CHANGE_KINDS.includes(raw.changeKind as ChangeKind)) {
      throw policyError(label, 'changeKind', `must be one of ${CHANGE_KINDS.join(', ')}`);
    }
    rule.changeKind = raw.changeKind as ChangeKind;
  }
  return rule;
}

function readPolicy(section: Raw): PolicyRule[] {
  const raw = section.policy;
  if (raw === undefined) return [];
  if (!Array.isArray(raw)) throw new Error('Setting acceptance.policy must be a list of rules.');
  const seen = new Set<string>();
  return raw.map((entry, index) => readPolicyRule(entry, index, seen));
}

function readAcceptance(root: Raw): Settings['acceptance'] {
  const section = readSection(root, 'acceptance');
  const mode = section.mode ?? 'warn';
  if (!ACCEPTANCE_MODES.includes(mode as AcceptanceMode)) {
    throw new Error(`Setting acceptance.mode must be one of ${ACCEPTANCE_MODES.join(', ')}.`);
  }
  const runs = section.propertyMinRuns ?? PROPERTY_MIN_RUNS_DEFAULT;
  if (typeof runs !== 'number' || !Number.isInteger(runs) || runs < 1 || runs > PROPERTY_RUNS_MAX) {
    throw new Error(`Setting acceptance.propertyMinRuns must be a whole number from 1 to ${PROPERTY_RUNS_MAX}.`);
  }
  return { mode: mode as AcceptanceMode, policy: readPolicy(section), propertyMinRuns: runs };
}

function readDriverText(driver: Raw, field: 'start' | 'health', key: string): string | undefined {
  const value = driver[field];
  if (value === undefined) return undefined;
  if (typeof value !== 'string' || value.trim() === '') {
    throw new Error(`Setting ${key}.${field} must be a non-empty string.`);
  }
  return value;
}

function readDriver(name: JourneyDriverName, raw: unknown): JourneyDriverSetting {
  const key = `journeys.drivers.${name}`;
  if (!isRecord(raw)) throw new Error(`Setting ${key} must be an object.`);
  const out: JourneyDriverSetting = {
    readyMs: readInt(raw, 'readyMs', `${key}.readyMs`, 1000, 300000, JOURNEY_READY_MS),
  };
  const start = readDriverText(raw, 'start', key);
  const health = readDriverText(raw, 'health', key);
  if (start !== undefined) out.start = start;
  if (health !== undefined) out.health = health;
  return out;
}

function readJourneyLimits(section: Raw): JourneyLimits {
  const dflt = SETTINGS_DEFAULTS.journeys.limits;
  const read = (field: keyof JourneyLimits) =>
    readInt(section, field, `journeys.limits.${field}`, 1, JOURNEY_MAX_BYTES, dflt[field]);
  return {
    screenshotBytes: read('screenshotBytes'),
    recordingBytes: read('recordingBytes'),
    logBytes: read('logBytes'),
    totalBytes: read('totalBytes'),
  };
}

function readJourneys(root: Raw): JourneySettings {
  const section = readSection(root, 'journeys');
  const rawDrivers = section.drivers ?? {};
  if (!isRecord(rawDrivers)) throw new Error('Setting journeys.drivers must be an object.');
  const drivers: JourneySettings['drivers'] = {};
  for (const name of JOURNEY_DRIVERS) {
    if (rawDrivers[name] !== undefined) drivers[name] = readDriver(name, rawDrivers[name]);
  }
  const limits = section.limits ?? {};
  if (!isRecord(limits)) throw new Error('Setting journeys.limits must be an object.');
  return { drivers, limits: readJourneyLimits(limits) };
}

function readParts(root: Raw): string[] {
  const parts = root.parts;
  if (parts === undefined) return [...PART_IDS];
  if (!Array.isArray(parts) || !parts.every(isPartId)) {
    throw new Error(`Setting parts must be a list of: ${PART_IDS.join(', ')}.`);
  }
  return [...new Set(parts as string[])];
}

function readProjectChecks(checks: Raw): string[] {
  const value = checks.project;
  if (value === undefined) return [];
  const ok = Array.isArray(value) && value.every((c) => typeof c === 'string' && c.trim() !== '');
  if (!ok) throw new Error('Setting checks.project must be a list of command strings.');
  return value as string[];
}

function readChecks(checks: Raw): Settings['checks'] {
  return {
    timeoutSeconds: readInt(checks, 'timeoutSeconds', 'checks.timeoutSeconds', 10, 3600, 120),
    fullSuiteGateSeconds:
      readInt(checks, 'fullSuiteGateSeconds', 'checks.fullSuiteGateSeconds', 10, 3600, 900),
    archiveSuiteMinutes:
      readInt(checks, 'archiveSuiteMinutes', 'checks.archiveSuiteMinutes', 1, 240, 30),
    project: readProjectChecks(checks),
  };
}

// Validate a raw config object and fill every default. Throws naming the key.
export function parseSettings(rawConfig: unknown): Settings {
  if (!isRecord(rawConfig)) throw new Error('Setting config must be a JSON object.');
  const root = rawConfig;
  const rawRoles = readSection(root, 'roles');
  const roles = {} as Record<SettingsRole, RoleSetting>;
  for (const role of ROLES) roles[role] = readRole(role, rawRoles[role], legacyRole(root, role));
  const routing = readSection(root, 'routing');
  if (routing.allowStrongerModel !== undefined && typeof routing.allowStrongerModel !== 'boolean') {
    throw new Error('Setting routing.allowStrongerModel must be true or false.');
  }
  if (routing.auto !== undefined && typeof routing.auto !== 'boolean') {
    throw new Error('Setting routing.auto must be true or false.');
  }
  const bench = readSection(root, 'benchmarks');
  const activity = readSection(root, 'activity');
  const review = readSection(root, 'review');
  const evals = readSection(root, 'evals');
  if (evals.judgeEachTask !== undefined && typeof evals.judgeEachTask !== 'boolean') {
    throw new Error('Setting evals.judgeEachTask must be true or false.');
  }
  return {
    roles,
    routing: {
      allowStrongerModel: routing.allowStrongerModel === true,
      auto: routing.auto === true,
    },
    limits: { cooldownMinutes: readCooldowns(readSection(root, 'limits')) },
    queue: {
      concurrency: readInt(readSection(root, 'queue'), 'concurrency', 'queue.concurrency', 1, 8, 2),
    },
    checks: readChecks(readSection(root, 'checks')),
    review: {
      timeoutSeconds: readInt(review, 'timeoutSeconds', 'review.timeoutSeconds', 10, 3600, 120),
    },
    evals: { judgeEachTask: evals.judgeEachTask === true },
    release: { breakingCheck: readBreakingCheck(root) },
    benchmarks: {
      minRate: readInt(bench, 'minRate', 'benchmarks.minRate', 1, 1000, 5),
      fewTasks: readInt(bench, 'fewTasks', 'benchmarks.fewTasks', 1, 1000, 10),
      targets: readTargets(bench),
    },
    activity: {
      retainDays: readInt(activity, 'retainDays', 'activity.retainDays', 1, 3650, 14),
      retainMegabytes:
        readInt(activity, 'retainMegabytes', 'activity.retainMegabytes', 1, 100000, 100),
    },
    parts: readParts(root),
    studio: readStudio(root),
    acceptance: readAcceptance(root),
    journeys: readJourneys(root),
  };
}
