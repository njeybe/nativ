import fs from 'node:fs';
import path from 'node:path';
import { ensureProjectId, replaceProjectId } from './project-id.js';
import { checkProject, copyRefusal, registerProject } from './project-registry.js';
import { execText } from './run-sync.js';
import { resolveStateHome } from './state-home.js';
import { LEGACY_DIRS } from './state-names.js';
import { unmanagedNotesDir } from './state-paths.js';

export interface BootstrapOptions {
  root: string;
  home?: string;
  newId?: boolean;
  adopt?: boolean;
  confirm?: string;
}

export interface BootstrapResult {
  status: 'new' | 'same' | 'moved' | 'copy' | 'in-tree';
  id: string | null;
  /** Entry names moved from a stray <root>/.nativ/ into the external local/ folder. */
  moved?: string[];
  /** Entry names left in <root>/.nativ/: the name is taken in local/, or the rename failed. */
  kept?: string[];
  /** Entry names moved from the notes folder nativ kept before init. */
  notesMoved?: string[];
  /** Entry names left in the notes folder: the name is taken, or the rename failed. */
  notesKept?: string[];
}

export interface NotesMove {
  moved: string[];
  kept: string[];
}

function requireGitRepo(root: string): void {
  try {
    execText('git', ['rev-parse', '--git-dir'], { cwd: root, stdio: 'ignore' });
  } catch {
    throw new Error(`${root} is not a git repository; run \`git init\` first.`);
  }
}

function createFolders(home: string, id: string): string {
  const local = path.join(home, 'projects', id, 'local');
  fs.mkdirSync(local, { recursive: true });
  return local;
}

// Renames only onto a free name. A taken name or a failed rename (e.g. across drives) returns
// false, and the caller reports the entry as kept.
function moveEntry(from: string, to: string): boolean {
  if (fs.existsSync(to)) return false;
  try {
    fs.renameSync(from, to);
  } catch {
    return false;
  }
  return true;
}

// Moves every entry of `from` into `to` by name only; `skip` names stay put. Creates `to` lazily.
function moveEntries(from: string, to: string, prefix = '', skip?: string): NotesMove {
  const result: NotesMove = { moved: [], kept: [] };
  for (const name of fs.readdirSync(from)) {
    if (name === skip) continue;
    fs.mkdirSync(to, { recursive: true });
    const done = moveEntry(path.join(from, name), path.join(to, name));
    (done ? result.moved : result.kept).push(prefix + name);
  }
  return result;
}

function isDir(dir: string): boolean {
  return fs.existsSync(dir) && fs.lstatSync(dir).isDirectory();
}

function removeIfEmpty(dir: string): void {
  if (isDir(dir) && fs.readdirSync(dir).length === 0) fs.rmdirSync(dir);
}

/**
 * Moves a stray <root>/.nativ/ into `local` by entry name only: *.local.json may hold
 * credentials, so nothing is read.
 */
export function adoptStraySettings(root: string, local: string): Pick<BootstrapResult, 'moved' | 'kept'> {
  const stray = path.join(root, LEGACY_DIRS.settings);
  if (!isDir(stray)) return {};
  const { moved, kept } = moveEntries(stray, local);
  removeIfEmpty(stray);
  return { moved, kept };
}

/**
 * Moves the notes folder kept for `root` before init: top-level entries into `stateDir`, entries
 * of its local/ into `settingsDir`. Names only; empty notes and worktrees folders are removed.
 */
export function adoptNotes(root: string, home: string, stateDir: string, settingsDir: string): NotesMove {
  const notes = unmanagedNotesDir(root, home);
  if (!isDir(notes)) return { moved: [], kept: [] };
  const top = moveEntries(notes, stateDir, '', 'local');
  const localNotes = path.join(notes, 'local');
  const inner = isDir(localNotes)
    ? moveEntries(localNotes, settingsDir, 'local/')
    : { moved: [], kept: [] };
  removeIfEmpty(localNotes);
  removeIfEmpty(notes);
  removeIfEmpty(path.join(home, 'worktrees', path.basename(notes)));
  return { moved: [...top.moved, ...inner.moved], kept: [...top.kept, ...inner.kept] };
}

function finish(home: string, root: string, id: string, status: BootstrapResult['status']) {
  registerProject(home, id, root);
  const local = createFolders(home, id);
  const notes = adoptNotes(root, home, path.dirname(local), local);
  const stray = adoptStraySettings(root, local);
  return { status, id, ...stray, notesMoved: notes.moved, notesKept: notes.kept };
}

/** Creates the id, registry entry and state folders for a repo; handles moved and copied folders. */
export function bootstrapState(opts: BootstrapOptions): BootstrapResult {
  const root = opts.root;
  const home = opts.home ?? resolveStateHome();
  if (fs.existsSync(path.join(root, LEGACY_DIRS.state))) return { status: 'in-tree', id: null };
  requireGitRepo(root);
  if (opts.newId) {
    return finish(home, root, replaceProjectId(root), 'new');
  }
  const id = ensureProjectId(root);
  const check = checkProject(home, id, root);
  if (check.status === 'copy' && !opts.adopt) throw new Error(copyRefusal(check.oldRoot));
  if (check.status === 'copy') {
    throw new Error(`The old folder ${check.oldRoot} still exists; --adopt needs it gone.`);
  }
  if (opts.adopt) {
    if (!opts.confirm) throw new Error('--adopt needs --confirm <id> with the typed project id.');
    if (opts.confirm !== id) throw new Error('The confirm value does not match the project id.');
  }
  return finish(home, root, id, check.status);
}
