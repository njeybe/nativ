import fs from 'node:fs';
import { parseJsonLoose } from './json-loose.js';
import { mutateProjectConfig, projectConfigPath } from '../modules/settings/settings-write.js';

export type EnforcementMode = 'off' | 'warn' | 'block';

export type NativProfile = 'prototype' | 'solo' | 'enterprise';

export interface ProfileSettings {
  profile: NativProfile;
  enforcement: EnforcementMode;
  governorMode: 'auto_adopt' | 'guard';
  testIntegrity: 'off' | 'block';
  allowHeadlessBypass: boolean;
  verifyIsolation: 'none' | 'clean';
  verifyIsolationFailure: 'warn' | 'block';
  skippedCheck: 'allow' | 'warn' | 'block';
  description: string;
}

export const PROFILE_DEFAULTS: Record<NativProfile, ProfileSettings> = {
  prototype: {
    profile: 'prototype',
    enforcement: 'warn',
    governorMode: 'auto_adopt',
    testIntegrity: 'off',
    allowHeadlessBypass: true,
    verifyIsolation: 'none',
    verifyIsolationFailure: 'warn',
    skippedCheck: 'allow',
    description: 'Hackathon & scratchpad mode: frictionless exploration, auto-adopting contracts, and relaxed scope.',
  },
  solo: {
    profile: 'solo',
    enforcement: 'block',
    governorMode: 'auto_adopt',
    testIntegrity: 'block',
    allowHeadlessBypass: true,
    verifyIsolation: 'clean',
    verifyIsolationFailure: 'warn',
    skippedCheck: 'warn',
    description:
      'Single-developer agility: blocks writes outside the task files, self-evolving contracts, '
      + 'and streamlined execution.',
  },
  enterprise: {
    profile: 'enterprise',
    enforcement: 'block',
    governorMode: 'guard',
    testIntegrity: 'block',
    allowHeadlessBypass: false,
    verifyIsolation: 'clean',
    verifyIsolationFailure: 'block',
    skippedCheck: 'block',
    description:
      'Full team rigor: strict contract boundaries, test integrity protection, '
      + 'circuit breakers, and air-gap.',
  },
};

export function loadProfile(root: string): NativProfile {
  try {
    const raw = parseJsonLoose<{ profile?: unknown }>(fs.readFileSync(projectConfigPath(root), 'utf8'));
    if (raw.profile === 'prototype' || raw.profile === 'solo' || raw.profile === 'enterprise') {
      return raw.profile;
    }
  } catch {
    // Missing config defaults to enterprise
  }
  return 'enterprise';
}

export function resolveActiveProfileSettings(root: string): ProfileSettings {
  const profile = loadProfile(root);
  const base = { ...PROFILE_DEFAULTS[profile] };
  try {
    const raw = parseJsonLoose<{
      enforcement?: unknown;
      governorMode?: unknown;
      testIntegrity?: unknown;
      verifyIsolation?: unknown;
      verifyIsolationFailure?: unknown;
      skippedCheck?: unknown;
    }>(fs.readFileSync(projectConfigPath(root), 'utf8'));

    if (raw.enforcement === 'off' || raw.enforcement === 'warn') base.enforcement = 'warn';
    if (raw.enforcement === 'block') base.enforcement = 'block';
    if (raw.governorMode === 'auto_adopt' || raw.governorMode === 'guard') {
      base.governorMode = raw.governorMode;
    }
    if (raw.testIntegrity === 'off') base.testIntegrity = 'off';
    // The check has no warn mode, so a saved warn runs it as block.
    if (raw.testIntegrity === 'warn' || raw.testIntegrity === 'block') base.testIntegrity = 'block';
    if (raw.verifyIsolation === 'none' || raw.verifyIsolation === 'clean') {
      base.verifyIsolation = raw.verifyIsolation;
    }
    if (raw.verifyIsolationFailure === 'warn' || raw.verifyIsolationFailure === 'block') {
      base.verifyIsolationFailure = raw.verifyIsolationFailure;
    }
    if (raw.skippedCheck === 'allow' || raw.skippedCheck === 'warn' || raw.skippedCheck === 'block') {
      base.skippedCheck = raw.skippedCheck;
    }
  } catch {
    // Keep base defaults
  }
  return base;
}

export function setProfile(root: string, profile: NativProfile): ProfileSettings {
  const profileSettings = PROFILE_DEFAULTS[profile];
  mutateProjectConfig(root, (config) => {
    config.profile = profile;
    config.enforcement = profileSettings.enforcement;
    config.governorMode = profileSettings.governorMode;
    config.testIntegrity = profileSettings.testIntegrity;
    config.verifyIsolation = profileSettings.verifyIsolation;
    config.verifyIsolationFailure = profileSettings.verifyIsolationFailure;
    config.skippedCheck = profileSettings.skippedCheck;
  });
  return profileSettings;
}

export interface VerifySettings {
  verifyEnv: string[];
  verifyLinks: string[];
}

const DEFAULT_VERIFY_LINKS = ['node_modules', '.venv', 'venv'];
const BLOCKED_ENV = new Set(['CI', 'GITHUB_ACTIONS', 'GITLAB_CI']);

function stringList(value: unknown, fallback: string[]): string[] {
  if (!Array.isArray(value)) return fallback;
  return value.filter((v): v is string => typeof v === 'string' && v.length > 0);
}

export function loadVerifySettings(root: string): VerifySettings {
  let raw: { verifyEnv?: unknown; verifyLinks?: unknown } = {};
  try {
    raw = parseJsonLoose(fs.readFileSync(projectConfigPath(root), 'utf8'));
  } catch {
    // Missing config keeps defaults
  }
  const verifyEnv = stringList(raw.verifyEnv, []).filter(
    (n) => !BLOCKED_ENV.has(n) && !n.startsWith('NATIV_'),
  );
  return { verifyEnv, verifyLinks: stringList(raw.verifyLinks, DEFAULT_VERIFY_LINKS) };
}
