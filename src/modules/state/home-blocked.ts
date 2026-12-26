// A sandbox that makes the nativ home read-only turns a write error into a plain message.
import path from 'node:path';

const SANDBOX_CODES = new Set(['EROFS', 'EACCES', 'EPERM']);

interface FsError {
  code?: unknown;
  path?: unknown;
}

function insideHome(file: string, home: string): boolean {
  const rel = path.relative(path.resolve(home), path.resolve(file));
  return rel.split(path.sep)[0] !== '..' && !path.isAbsolute(rel);
}

/** The message for a sandbox write refusal inside the nativ home, else null. Never a stack trace. */
export function homeBlockedMessage(error: unknown, home: string): string | null {
  if (typeof error !== 'object' || error === null) return null;
  const { code, path: file } = error as FsError;
  if (typeof code !== 'string' || !SANDBOX_CODES.has(code)) return null;
  if (typeof file !== 'string' || !insideHome(file, home)) return null;
  const name = path.relative(path.resolve(home), path.resolve(file)) || '.';
  return [
    `nativ could not write ${name} in its home folder; this looks like a sandbox.`,
    'In Codex, use the nativ MCP tools (for example nativ_task_complete), which run outside the sandbox.',
    'Or run this command outside the sandbox.',
  ].join('\n');
}
