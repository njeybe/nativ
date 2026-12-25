import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { fork, type ChildProcess } from 'node:child_process';
import pc from 'picocolors';
import {
  resolveAssetDir,
  resolveState,
  statePath,
  writeJsonAtomicSync,
} from '../modules/state/index.js';
import {
  openBrowser,
  parsePortOption,
  runDbUi,
  STOP_SIGNALS,
  startCore,
  type CoreStart,
} from './db.js';

const DEFAULT_NEW_STUDIO_PORT = 4790;
const READY_TIMEOUT_MS = 20_000;
const STOP_GRACE_MS = 3_000;

export interface NewStudioOptions {
  port?: string | number;
  open?: boolean;
  origin?: string;
  contact?: string;
  /** Folder holding host.mjs and web/. Tests point it at fake hosts. */
  studioDir?: string;
  /** Replaces the browser opener. Tests only. */
  opener?: (url: string) => void;
}

type HostReply =
  | { type: 'ready'; url: string; openUrl: string | null }
  | { type: 'failed'; message: string };

interface Studio {
  host: string;
  web: string;
}

interface SavedAddress {
  origin: string;
  port: number;
}

interface AddressMessage {
  id: number;
  address: SavedAddress | null;
}

function isHttpsOrigin(origin: string): boolean {
  try {
    const url = new URL(origin);
    return url.protocol === 'https:' && url.origin === origin;
  } catch {
    return false;
  }
}

function isPort(port: unknown): port is number {
  return typeof port === 'number' && Number.isInteger(port) && port >= 1 && port <= 65535;
}

function parseSavedAddress(raw: unknown): SavedAddress | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const { origin, port } = raw as Record<string, unknown>;
  if (typeof origin !== 'string' || !isHttpsOrigin(origin) || !isPort(port)) return null;
  return { origin, port };
}

// Reads the private address kept for this project; a broken file is ignored with one warning.
function readSavedAddress(file: string): SavedAddress | null {
  if (!fs.existsSync(file)) return null;
  try {
    const saved = parseSavedAddress(JSON.parse(fs.readFileSync(file, 'utf8')));
    if (saved) return saved;
  } catch {
    // Reported below with the file name, so the launch still goes ahead.
  }
  console.error(`Ignoring ${file}: it does not hold a valid Studio address.`);
  return null;
}

// The host numbers its requests from 1, so only a non-negative integer is a valid id.
function isRequestId(id: unknown): id is number {
  return typeof id === 'number' && Number.isInteger(id) && id >= 0;
}

function parseAddressMessage(raw: unknown): AddressMessage | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const msg = raw as Record<string, unknown>;
  if (msg.type !== 'address' || !isRequestId(msg.id)) return null;
  if (msg.origin === null) return { id: msg.id, address: null };
  const address = parseSavedAddress(msg);
  return address ? { id: msg.id, address } : null;
}

// Writes the address, or removes the file when the host sent a null origin.
function saveAddress(file: string, address: SavedAddress | null): boolean {
  try {
    if (address) writeJsonAtomicSync(file, address);
    else fs.rmSync(file, { force: true });
    return true;
  } catch (err) {
    console.error(pc.red(`\n✖ Could not save the Studio address to ${file}: ${errorText(err)}\n`));
    return false;
  }
}

function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function answerAddressRequests(child: ChildProcess, file: string): void {
  child.on('message', (raw: unknown) => {
    const message = parseAddressMessage(raw);
    if (!message) return;
    const ok = saveAddress(file, message.address);
    if (child.connected) child.send({ type: 'address-saved', id: message.id, ok });
  });
}

function parseOpenRequest(raw: unknown): string | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const msg = raw as Record<string, unknown>;
  return msg.type === 'open' && typeof msg.url === 'string' ? msg.url : null;
}

// Only the host's own sign-in link: loopback, the port it reported ready on, and /api/open.
function isSignInLink(link: string, readyUrl: string): boolean {
  if (!URL.canParse(link) || !URL.canParse(readyUrl)) return false;
  const target = new URL(link);
  return (
    target.protocol === 'http:' &&
    target.hostname === '127.0.0.1' &&
    target.port === new URL(readyUrl).port &&
    target.pathname === '/api/open'
  );
}

// Opens the browser for each sign-in link the host sends after it is ready; anything else is ignored.
function answerOpenRequests(child: ChildProcess, readyUrl: string, opener: (url: string) => void): void {
  child.on('message', (raw: unknown) => {
    const link = parseOpenRequest(raw);
    if (link && isSignInLink(link, readyUrl)) opener(link);
  });
}

function findStudio(studioDir?: string): Studio | null {
  const dir = studioDir ?? builtStudioDir();
  if (!dir) return null;
  const host = path.join(dir, 'host.mjs');
  const web = path.join(dir, 'web');
  const complete = fs.existsSync(host) && fs.existsSync(path.join(web, 'index.html'));
  return complete ? { host, web } : null;
}

function builtStudioDir(): string | null {
  try {
    return resolveAssetDir(import.meta.url, 'studio');
  } catch {
    return null;
  }
}

function plain(text: string): string {
  return text.replace(/[\u0000-\u001f\u007f]/g, ' ');
}

function parseReply(raw: unknown): HostReply | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const reply = raw as Record<string, unknown>;
  if (reply.type === 'failed') {
    return { type: 'failed', message: typeof reply.message === 'string' ? reply.message : 'Studio could not start.' };
  }
  if (reply.type !== 'ready' || typeof reply.url !== 'string') return null;
  const openUrl = typeof reply.openUrl === 'string' ? reply.openUrl : null;
  return { type: 'ready', url: reply.url, openUrl };
}

/** Resolves with the host's first ready or failed message, or a failure if it dies or stalls. */
function waitForReply(child: ChildProcess): Promise<HostReply> {
  return new Promise((resolve) => {
    const finish = (reply: HostReply): void => {
      clearTimeout(timer);
      child.off('message', onMessage);
      child.off('exit', onExit);
      child.off('error', onError);
      resolve(reply);
    };
    const onMessage = (raw: unknown): void => {
      const reply = parseReply(raw);
      if (reply) finish(reply);
    };
    const onExit = (): void => finish({ type: 'failed', message: 'The Studio stopped before it was ready.' });
    const onError = (err: Error): void => finish({ type: 'failed', message: `The Studio could not start: ${err.message}` });
    const timer = setTimeout(
      () => finish({ type: 'failed', message: 'The Studio did not start within 20 seconds.' }),
      READY_TIMEOUT_MS,
    );
    child.on('message', onMessage);
    child.once('exit', onExit);
    child.once('error', onError);
  });
}

// SIGKILL: a frozen host never handles SIGTERM, so it would keep both ports open.
function killHost(child: ChildProcess): void {
  if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
}

async function closeCore(core: CoreStart): Promise<void> {
  core.handle.server.closeAllConnections?.();
  await core.handle.close();
}

// A dead host can leave the terminal raw, so Ctrl+C arrives as a 0x03 byte, not SIGINT.
// A readline interface on stdin turns that byte into an event and restores the terminal.
function waitForInterrupt(): Promise<void> {
  return new Promise((resolve) => {
    const input = process.stdin.isTTY
      ? readline.createInterface({ input: process.stdin, terminal: true, historySize: 0 })
      : undefined;
    let finished = false;
    const done = (): void => {
      if (finished) return;
      finished = true;
      for (const name of STOP_SIGNALS) process.off(name, done);
      input?.close();
      if (input) process.stdin.pause();
      resolve();
    };
    input?.on('SIGINT', done);
    input?.on('close', done);
    for (const name of STOP_SIGNALS) process.on(name, done);
  });
}

async function useOldStudio(targetDir: string, options: NewStudioOptions): Promise<void> {
  if (options.origin || options.contact) {
    console.error(pc.red('\n✖ The new Studio is not part of this install, and the previous Studio has no --origin or --contact.\n'));
    process.exitCode = 1;
    return;
  }
  console.log('The new Studio is not part of this install. Opening the previous Studio instead.');
  const port = options.port === undefined ? undefined : String(options.port);
  await runDbUi(targetDir, { port, open: options.open });
}

function coreUrl(core: CoreStart): string {
  return `http://127.0.0.1:${core.handle.port}/`;
}

function startMessage(
  studio: Studio,
  core: CoreStart,
  port: number,
  options: NewStudioOptions,
  savedAddress: SavedAddress | null,
) {
  return {
    type: 'start',
    corePort: core.handle.port,
    launchLink: core.interactive ? core.human.launchUrl(coreUrl(core)) : null,
    port,
    web: studio.web,
    origin: options.origin,
    contact: options.contact,
    interactive: core.interactive,
    // The host's schema is strict: without a saved address the key must be absent.
    ...(savedAddress ? { savedAddress } : {}),
  };
}

/** Starts Core here, runs the Studio host as a child, and keeps both until one of them ends. */
export async function runNewStudio(targetDirArg?: string, options: NewStudioOptions = {}): Promise<void> {
  const targetDir = path.resolve(targetDirArg || process.cwd());
  const studio = findStudio(options.studioDir);
  if (!studio) return useOldStudio(targetDir, options);

  const port = parsePortOption(options.port === undefined ? undefined : String(options.port), DEFAULT_NEW_STUDIO_PORT);
  if (port === null) return;

  const addressFile = statePath(resolveState(targetDir), 'studioAddress');
  const savedAddress = readSavedAddress(addressFile);

  let core: CoreStart;
  try {
    core = await startCore(targetDir);
  } catch (err) {
    console.error(pc.red(`\n✖ Failed to start nativ: ${err instanceof Error ? err.message : String(err)}\n`));
    process.exitCode = 1;
    return;
  }

  const child = fork(studio.host, [], { stdio: ['inherit', 'inherit', 'inherit', 'ipc'], windowsHide: true });
  const exited = new Promise<number | null>((resolve) => child.once('exit', (code) => resolve(code)));
  answerAddressRequests(child, addressFile);
  let stopping = false;
  const onSignal = (): void => {
    if (stopping) {
      killHost(child);
      return;
    }
    stopping = true;
    if (child.exitCode !== null || child.signalCode !== null) return;
    if (child.connected) child.send({ type: 'stop' });
    const timer = setTimeout(() => killHost(child), STOP_GRACE_MS);
    void exited.then(() => clearTimeout(timer));
  };
  for (const name of STOP_SIGNALS) process.on(name, onSignal);

  try {
    child.send(startMessage(studio, core, port, options, savedAddress));
    const reply = await waitForReply(child);
    if (reply.type === 'failed') {
      killHost(child);
      await exited;
      if (!stopping) {
        console.error(pc.red(`\n✖ ${plain(reply.message)}`));
        console.error('To open the previous Studio: nativ studio --legacy\n');
        process.exitCode = 1;
      }
      return;
    }
    const opener = options.opener ?? openBrowser;
    if (options.open !== false) opener(reply.openUrl ?? reply.url);
    answerOpenRequests(child, reply.url, opener);
    const code = await exited;
    if (stopping || code === 0) return;
    console.log(pc.red('\nThe Studio window stopped working. nativ is still running.'));
    console.log(`  ${core.human.launchUrl(coreUrl(core))}`);
    console.log(pc.dim('  Press Ctrl+C to stop.\n'));
    await waitForInterrupt();
  } finally {
    for (const name of STOP_SIGNALS) process.off(name, onSignal);
    killHost(child);
    await closeCore(core);
  }
}
