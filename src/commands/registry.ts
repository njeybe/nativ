// Lazy entry points for commands that pull in the Studio server, database or runner code.
// Each wrapper loads its module on first call, so starting the CLI stays cheap.
import type { PartId } from '../modules/settings/index.js';

type Args<T extends (...a: never[]) => unknown> = Parameters<T>;

// First argument of every wrapped command is the optional project folder.
async function gate(id: PartId, dir?: string) {
  const path = await import('node:path');
  const { loadSettings, requirePart } = await import('../modules/settings/index.js');
  requirePart(loadSettings(path.resolve(dir || process.cwd())).parts, id);
}

type Handler = (...a: unknown[]) => unknown;

// Wraps a command handler so it stops when its part is off. dirIndex is the position of the
// project folder argument; without it the folder comes from the options (--dir) or the cwd.
export function gated(command: string, load: () => Promise<Handler>, dirIndex?: number): Handler {
  return async (...a) => {
    const { COMMAND_PARTS } = await import('../modules/settings/index.js');
    const id = COMMAND_PARTS[command];
    if (!id) throw new Error(`Command ${command} has no part`);
    await gate(id, folderArg(a, dirIndex));
    return (await load())(...a);
  };
}

function folderArg(args: unknown[], dirIndex?: number): string | undefined {
  if (dirIndex !== undefined) return args[dirIndex] as string | undefined;
  const last = args[args.length - 1] as { dir?: string } | undefined;
  return last?.dir;
}

type DbModule = typeof import('./db.js');
type StudioModule = typeof import('./studio.js');
type QueueModule = typeof import('./queue.js');
type RunsModule = typeof import('./runs.js');

export async function runDbStatus(...a: Args<DbModule['runDbStatus']>) {
  await gate('db', a[0] as string | undefined);
  return (await import('./db.js')).runDbStatus(...a);
}

export async function runDbInspect(...a: Args<DbModule['runDbInspect']>) {
  await gate('db', a[0] as string | undefined);
  return (await import('./db.js')).runDbInspect(...a);
}

export async function runDbDiff(...a: Args<DbModule['runDbDiff']>) {
  await gate('db', a[0] as string | undefined);
  return (await import('./db.js')).runDbDiff(...a);
}

export async function runDbSync(...a: Args<DbModule['runDbSync']>) {
  await gate('db', a[0] as string | undefined);
  return (await import('./db.js')).runDbSync(...a);
}

export async function runDbUi(...a: Args<DbModule['runDbUi']>) {
  await gate('db', a[0] as string | undefined);
  return (await import('./db.js')).runDbUi(...a);
}

type StudioOptions = Parameters<StudioModule['runNewStudio']>[1] & { legacy?: boolean };

export async function runStudio(targetDir?: string, options: StudioOptions = {}) {
  await gate('studio', targetDir);
  if (!options.legacy) return (await import('./studio.js')).runNewStudio(targetDir, options);
  if (options.origin || options.contact) {
    console.error('--legacy cannot be used with --origin or --contact.');
    process.exitCode = 1;
    return;
  }
  const port = options.port === undefined ? undefined : String(options.port);
  return (await import('./db.js')).runDbUi(targetDir, { port, open: options.open });
}

export async function runQueueStart(...a: Args<QueueModule['runQueueStart']>) {
  await gate('queue', a[0] as string | undefined);
  return (await import('./queue.js')).runQueueStart(...a);
}

export async function runQueueStop(...a: Args<QueueModule['runQueueStop']>) {
  await gate('queue', a[0] as string | undefined);
  return (await import('./queue.js')).runQueueStop(...a);
}

export async function runQueuePause(...a: Args<QueueModule['runQueuePause']>) {
  await gate('queue', a[0] as string | undefined);
  return (await import('./queue.js')).runQueuePause(...a);
}

export async function runQueueStatus(...a: Args<QueueModule['runQueueStatus']>) {
  await gate('queue', a[0] as string | undefined);
  return (await import('./queue.js')).runQueueStatus(...a);
}

export async function runRunsList(...a: Args<RunsModule['runRunsList']>) {
  await gate('queue', a[0] as string | undefined);
  return (await import('./runs.js')).runRunsList(...a);
}

export async function runRunsShow(...a: Args<RunsModule['runRunsShow']>) {
  await gate('queue', a[0] as string | undefined);
  return (await import('./runs.js')).runRunsShow(...a);
}

export async function runMcp(...a: Args<typeof import('./mcp.js')['runMcp']>) {
  return (await import('./mcp.js')).runMcp(...a);
}

export async function runParts(...a: Args<typeof import('./parts.js')['runParts']>) {
  return (await import('./parts.js')).runParts(...a);
}
