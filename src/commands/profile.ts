import path from 'node:path';
import pc from 'picocolors';
import {
  setProfile, resolveActiveProfileSettings, NativProfile, PROFILE_DEFAULTS, type ProfileSettings,
} from '../core/profiles.js';
import { refuseNonOwner } from './settings.js';

export interface ProfileOptions {
  json?: boolean;
  // Tests pass true to stand in for a terminal.
  interactive?: boolean;
}

// Settings in display order, each with the label the owner reads.
const SHOWN_SETTINGS: Array<{ key: keyof ProfileSettings; label: string }> = [
  { key: 'enforcement', label: 'Enforcement' },
  { key: 'governorMode', label: 'Governor' },
  { key: 'testIntegrity', label: 'Test Integrity' },
  { key: 'skippedCheck', label: 'Skipped check' },
  { key: 'verifyIsolation', label: 'Clean copy' },
  { key: 'verifyIsolationFailure', label: 'Clean copy failure' },
];

const LABEL_WIDTH = 20;

function settingRow(label: string, value: string): string {
  const name = `${label}:`.padEnd(LABEL_WIDTH);
  return pc.dim(`  • ${name}`) + pc.white(value);
}

// The value in use; when an override changed it, the profile's own value follows.
function valueText(settings: ProfileSettings, key: keyof ProfileSettings): string {
  const value = String(settings[key]);
  const fromProfile = PROFILE_DEFAULTS[settings.profile][key];
  if (settings[key] === fromProfile) return value;
  return `${value} (the profile has ${fromProfile})`;
}

// Keys whose value in use differs from the profile's defaults.
function overridesOf(settings: ProfileSettings): Array<keyof ProfileSettings> {
  const defaults = PROFILE_DEFAULTS[settings.profile];
  const keys = Object.keys(settings) as Array<keyof ProfileSettings>;
  return keys.filter((key) => settings[key] !== defaults[key]);
}

function showProfile(root: string, options: ProfileOptions): void {
  const settings = resolveActiveProfileSettings(root);
  if (options.json) {
    console.log(JSON.stringify({ ...settings, overrides: overridesOf(settings) }, null, 2));
    return;
  }
  console.log(pc.bold(pc.cyan(`\nCurrent nativ Profile: `)) + pc.yellow(settings.profile.toUpperCase()));
  console.log(pc.dim(`  ${settings.description}\n`));
  for (const { key, label } of SHOWN_SETTINGS) {
    console.log(settingRow(label, valueText(settings, key)));
  }
  console.log(settingRow('Headless CI/CD', settings.allowHeadlessBypass ? 'enabled' : 'restricted'));
  console.log(pc.dim('\nTo switch profile: ') + pc.white('nativ profile [prototype | solo | enterprise]\n'));
}

export async function runProfileCommand(
  profileArg?: string,
  targetDirArg?: string,
  options: ProfileOptions = {}
): Promise<void> {
  const root = path.resolve(targetDirArg || process.cwd());

  if (!profileArg) {
    showProfile(root, options);
    return;
  }

  const p = profileArg.toLowerCase() as NativProfile;
  if (p !== 'prototype' && p !== 'solo' && p !== 'enterprise') {
    console.error(pc.red(`\n✖ Invalid profile "${profileArg}". Choose prototype, solo, or enterprise.\n`));
    process.exitCode = 1;
    return;
  }
  if (refuseNonOwner(`nativ profile ${p}`, options.interactive)) return;

  const updated = setProfile(root, p);
  if (options.json) {
    console.log(JSON.stringify(updated, null, 2));
    return;
  }

  console.log(pc.green(`\n✔ Switched active profile to `) + pc.bold(pc.cyan(p.toUpperCase())));
  console.log(pc.dim(`  ${updated.description}\n`));
  console.log(pc.dim('  • Enforcement:      ') + pc.white(updated.enforcement));
  console.log(pc.dim('  • Governor:         ') + pc.white(updated.governorMode));
  console.log(pc.dim('  • Test Integrity:   ') + pc.white(updated.testIntegrity));
  console.log('');
}
