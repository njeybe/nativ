// The read-only views: bare `nativ` (project summary) and `nativ config`.
import fs from 'node:fs';
import path from 'node:path';
import pc from 'picocolors';
import { projectOverview } from '../modules/app/index.js';
import {
  PART_IDS, ROLES, enabledParts, loadProfile, loadSettings, resolveRole, type Settings,
} from '../modules/settings/index.js';
import { resolveMainRoot, resolveState, statePath } from '../modules/state/index.js';

export async function runOverview(): Promise<void> {
  const state = resolveState(process.cwd());
  const queue = fs.existsSync(statePath(state, 'queueLock'))
    ? await import('../modules/execution/index.js')
    : undefined;
  const run = projectOverview(state, queue?.queueOwnsLoop);
  for (const line of run.errors) console.error(line);
  if (run.lines.length) console.log(run.lines.join('\n'));
  if (run.failed) process.exitCode = 1;
}

function modelLines(root: string): string[] {
  return ROLES.map((role) => {
    const { provider, model, effort } = resolveRole(root, role);
    return `  ${role}: ${provider}, ${model ?? 'provider default'}, effort ${effort ?? 'default'}`;
  });
}

function configLines(root: string, settings: Settings): string[] {
  const on = enabledParts(settings.parts);
  const off = PART_IDS.filter((id) => !on.includes(id));
  return [
    pc.bold(`Configuration of ${root} (read-only)`),
    '',
    `Profile: ${loadProfile(root)}`,
    '  See or switch: nativ profile',
    '',
    'Models by role:',
    ...modelLines(root),
    '  Available models: nativ models    Advice: nativ models suggest',
    '',
    `Parts on: ${on.join(', ') || 'none'}`,
    `Parts off: ${off.join(', ') || 'none'}`,
    '  See or switch: nativ parts',
    '',
    'Settings:',
    `  checks.project: ${settings.checks.project.length} configured`,
    `  routing.allowStrongerModel: ${settings.routing.allowStrongerModel}`,
    `  routing.auto: ${settings.routing.auto}`,
    '',
    'Changes by the owner, in a terminal:',
    '  nativ settings set <key> <value>',
    '  nativ models set <role> --model <id>',
  ];
}

export function runConfig(targetDirArg?: string): void {
  const target = path.resolve(targetDirArg || process.cwd());
  if (!fs.existsSync(target) || !fs.statSync(target).isDirectory()) {
    console.error(pc.red(`✖ No folder ${targetDirArg}. nativ config only shows settings.`));
    console.error('To change them: nativ settings set, nativ models set, nativ profile or nativ parts.');
    process.exitCode = 1;
    return;
  }
  const root = resolveMainRoot(target);
  try {
    console.log(configLines(root, loadSettings(root)).join('\n'));
  } catch (err) {
    console.error(pc.red(`✖ Cannot read the settings: ${(err as Error).message}`));
    process.exitCode = 1;
  }
}
