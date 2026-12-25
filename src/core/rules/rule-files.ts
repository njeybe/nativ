// The files a rule run sees: the project on disk, or a set of texts in memory for a rule's examples.
import fs from 'node:fs';
import path from 'node:path';
import { listProjectFiles } from '../contract-drift/source-files.js';
import { isSecretPath, LEGACY_DIRS, normalizeSlashes, resolveProjectRoot } from '../../modules/state/index.js';

const MAX_BYTES = 512 * 1024;
const SCRIPT = /\.(?:ts|tsx|mts|cts|js|jsx|mjs|cjs|vue|svelte)$/i;
const DECLARATION = /\.d\.(?:ts|mts|cts)$/i;
const BLOCK_FILE = /\.(?:vue|svelte)$/i;
const SCRIPT_BLOCK = /<script\b[^>]*>([\s\S]*?)<\/script>/gi;

export interface RuleFiles {
  list: string[];
  has(file: string): boolean;
  /** Text of one file; null when it is missing, unreadable, outside the project or over 512 KB. */
  read(file: string): string | null;
  /** Files read() refused for their size. */
  tooLarge: Set<string>;
}

/** The project-relative form of a path, or null when it is absolute, leaves the project or is secret. */
function safePath(file: string): string | null {
  const slashed = normalizeSlashes(file);
  if (slashed.startsWith('/') || path.win32.isAbsolute(slashed)) return null;
  const clean = path.posix.normalize(slashed);
  if (clean === '..' || clean.startsWith('../')) return null;
  if (isSecretPath(clean) || path.posix.basename(clean).toLowerCase().startsWith('.env')) return null;
  return clean;
}

export function diskFiles(root: string): RuleFiles {
  const list = listProjectFiles(root);
  const known = new Set(list);
  const tooLarge = new Set<string>();
  const read = (file: string): string | null => {
    const clean = safePath(file);
    if (clean === null) return null;
    const candidate = path.join(root, clean);
    try {
      const full = fs.realpathSync(candidate);
      if (safePath(path.relative(fs.realpathSync(root), full)) === null) return null;
      const stat = fs.statSync(full);
      if (!stat.isFile()) return null;
      if (stat.size > MAX_BYTES) {
        tooLarge.add(clean);
        return null;
      }
      return fs.readFileSync(full, 'utf8');
    } catch {
      return null; // a missing or unreadable file reads as absent
    }
  };
  return { list, has: (file) => known.has(normalizeSlashes(file)), read, tooLarge };
}

export function memoryFiles(files: Record<string, string>): RuleFiles {
  const list = Object.keys(files).map(normalizeSlashes);
  const texts = new Map(Object.entries(files).map(([name, text]) => [normalizeSlashes(name), text]));
  const tooLarge = new Set<string>();
  const read = (file: string): string | null => {
    const clean = safePath(file);
    if (clean === null) return null;
    const text = texts.get(clean);
    if (text === undefined) return null;
    if (Buffer.byteLength(text) > MAX_BYTES) {
      tooLarge.add(clean);
      return null;
    }
    return text;
  };
  return { list, has: (file) => texts.has(normalizeSlashes(file)), read, tooLarge };
}

export function isScript(file: string): boolean {
  return SCRIPT.test(file) && !DECLARATION.test(file);
}

/** For .vue and .svelte, keeps only the script blocks; everything else becomes spaces, newlines stay. */
export function scriptText(file: string, text: string): string {
  if (!BLOCK_FILE.test(file)) return text;
  const out = text.replace(/[^\n]/g, ' ').split('');
  for (const match of text.matchAll(SCRIPT_BLOCK)) {
    const start = match.index + match[0].length - '</script>'.length - match[1].length;
    for (let i = 0; i < match[1].length; i++) out[start + i] = match[1][i];
  }
  return out.join('');
}

export function checkoutRoot(dir: string): string {
  let current = path.resolve(dir);
  while (true) {
    if (fs.existsSync(path.join(current, '.git')) || fs.existsSync(path.join(current, LEGACY_DIRS.state))) {
      return current;
    }
    const parent = path.dirname(current);
    if (parent === current) return resolveProjectRoot(dir);
    current = parent;
  }
}
