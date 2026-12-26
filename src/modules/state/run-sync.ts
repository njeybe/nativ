// Synchronous commands that tolerate the Codex sandbox, which reports EPERM after a run that worked.
import { spawnSync, type SpawnSyncOptions, type SpawnSyncReturns } from 'node:child_process';

export type SpawnFn = (
  file: string, args: string[], options: SpawnSyncOptions,
) => SpawnSyncReturns<string | Buffer>;

const SANDBOX_CODES = ['EPERM', 'EACCES'];

export class CommandError extends Error {
  status: number | null;
  stderr: string;

  constructor(message: string, status: number | null, stderr: string) {
    super(message);
    this.name = 'CommandError';
    this.status = status;
    this.stderr = stderr;
  }
}

export function runSync(
  file: string, args: string[], options: SpawnSyncOptions & { encoding: 'utf8' }, spawn?: SpawnFn,
): SpawnSyncReturns<string>;
export function runSync(
  file: string, args: string[], options?: SpawnSyncOptions, spawn?: SpawnFn,
): SpawnSyncReturns<string | Buffer>;
// A number status means the process ran and exited, so an error after it is not a failure.
export function runSync(
  file: string, args: string[], options: SpawnSyncOptions = {}, spawn: SpawnFn = spawnSync,
): SpawnSyncReturns<string | Buffer> {
  const result = spawn(file, args, options);
  if (typeof result.status !== 'number') return result;
  return { ...result, error: undefined };
}

function commandLabel(file: string, args: string[]): string {
  return [file, ...args].join(' ');
}

function nullStatusError(file: string, args: string[], error: Error | undefined): Error {
  const label = commandLabel(file, args);
  const code = (error as NodeJS.ErrnoException | undefined)?.code;
  if (error && code && SANDBOX_CODES.includes(code)) {
    return new CommandError(
      `"${label}" was blocked by the sandbox (${code}); allow this command in the sandbox and rerun.`,
      null,
      '',
    );
  }
  return error ?? new CommandError(`"${label}" ended without an exit status.`, null, '');
}

// Drop-in for execFileSync with utf8 output: returns stdout, throws on any failed run.
export function execText(
  file: string, args: string[], options: SpawnSyncOptions = {}, spawn: SpawnFn = spawnSync,
): string {
  const result = runSync(file, args, { ...options, encoding: 'utf8' }, spawn);
  if (result.status === null) throw nullStatusError(file, args, result.error);
  // Node reports null for a stream that was ignored or inherited, so it has no text.
  const stdout = result.stdout?.toString() ?? '';
  const stderr = result.stderr?.toString() ?? '';
  if (result.status !== 0) {
    const message = `"${commandLabel(file, args)}" exited with status ${result.status}: ${stderr.trim()}`;
    throw new CommandError(message, result.status, stderr);
  }
  return stdout;
}
