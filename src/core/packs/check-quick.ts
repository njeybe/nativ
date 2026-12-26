import type { CheckPack } from './pack-schema.js';
import { runSync } from '../../modules/state/index.js';
import { detectPackageManager, detectPacks, matchesDetect } from './pack-detect.js';

export interface QuickResult {
  pack: string;
  check: string;
  command: string;
  pass: boolean;
}

/** Quotes one path for the shell that runs the check: cmd.exe on win32, else POSIX. */
export function shellQuote(file: string, platform: string = process.platform): string {
  if (platform === 'win32') return `"${file.replaceAll('"', '""')}"`;
  return `'${file.replaceAll("'", "'\\''")}'`;
}

/** Changed and untracked files from git; throws when git fails. */
export function gitChangedFiles(root: string): string[] {
  const run = (args: string[]) => {
    const res = runSync('git', args, { cwd: root, encoding: 'utf8' });
    if (res.error || res.status !== 0) {
      const why = res.error?.message ?? res.stderr?.trim() ?? `exit ${res.status}`;
      throw new Error(`git ${args[0]} failed: ${why}`);
    }
    return res.stdout ?? '';
  };
  const lines = `${run(['diff', '--name-only', '--diff-filter=d', 'HEAD'])}\n${run(['ls-files', '--others', '--exclude-standard'])}`;
  return [...new Set(lines.split('\n').map((l) => l.trim()).filter(Boolean))];
}

/** Per-file checks of matching packs with {files} filled in; no proof is written. */
export function runQuickChecks(
  root: string,
  packs: CheckPack[],
  files: string[] = gitChangedFiles(root),
): QuickResult[] {
  if (files.length === 0) return [];
  const pm = detectPackageManager(root);
  const quoted = files.map((f) => shellQuote(f)).join(' ');
  const out: QuickResult[] = [];
  for (const pack of detectPacks(root, packs)) {
    for (const check of pack.checks) {
      if (!check.perFile) continue;
      if (check.requires && !matchesDetect(root, check.requires)) continue;
      const command = check.command.replaceAll('{pm}', pm).replaceAll('{files}', quoted);
      const timeout = check.timeoutSeconds ? check.timeoutSeconds * 1000 : undefined;
      const run = runSync(command, [], { cwd: root, shell: true, stdio: 'inherit', timeout });
      out.push({ pack: pack.id, check: check.id, command, pass: run.status === 0 });
    }
  }
  return out;
}
