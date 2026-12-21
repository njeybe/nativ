import { rolesOfKind } from '../../modules/state/index.js';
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
  acceptance: { mode: AcceptanceMode };
}

export const ACCEPTANCE_MODES = ['warn', 'block', 'off'] as const;
export type AcceptanceMode = (typeof ACCEPTANCE_MODES)[number];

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
  acceptance: { mode: 'warn' },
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

// `acceptance.policy` is read by a later task; it is left alone here, not rejected.
function readAcceptance(root: Raw): Settings['acceptance'] {
  const mode = readSection(root, 'acceptance').mode ?? 'warn';
  if (!ACCEPTANCE_MODES.includes(mode as AcceptanceMode)) {
    throw new Error(`Setting acceptance.mode must be one of ${ACCEPTANCE_MODES.join(', ')}.`);
  }
  return { mode: mode as AcceptanceMode };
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
  };
}
