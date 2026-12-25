import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { killTree } from '../verifier/executor.js';
import { buildVerifyEnv } from '../verifier/verify-env.js';

export type DriverKind = 'web' | 'api' | 'cli';
export type DriverStep = 'start' | 'ready' | 'run' | 'stop';

/** Same shape as the journeys.drivers settings; kept local to avoid a deep import. */
export interface JourneyDriverSetting {
  start?: string;
  health?: string;
  readyMs: number;
}

export interface DriverConfig {
  kind: DriverKind;
  cwd: string;
  setting?: JourneyDriverSetting;
  verifyEnv?: string[];
}

export interface DriverContext {
  port: number | null;
  url: string | null;
  dir: string;
}

const POLL_MS = 250;
const STOP_WAIT_MS = 5000;
const DEFAULT_READY_MS = 30000;
const LAST_LINES = 20;

export class JourneyDriverError extends Error {
  /** Set by withDriver so callers can check the port and folder were released. */
  port: number | null = null;
  dir = '';

  constructor(
    readonly step: DriverStep,
    message: string,
    readonly lastLines: string[] = [],
  ) {
    const tail = lastLines.length > 0 ? `\n${lastLines.join('\n')}` : '';
    super(`Journey driver failed at step ${step}: ${message}${tail}`);
    this.name = 'JourneyDriverError';
  }
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export function findFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address() as net.AddressInfo;
      server.close(() => resolve(port));
    });
  });
}

function accepts(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = net.connect({ port, host: '127.0.0.1' });
    socket.once('connect', () => { socket.destroy(); resolve(true); });
    socket.once('error', () => resolve(false));
  });
}

function healthy(port: number, path: string): Promise<boolean> {
  return new Promise((resolve) => {
    const req = http.get({ host: '127.0.0.1', port, path, timeout: 1000 }, (res) => {
      res.resume();
      resolve((res.statusCode ?? 500) < 500);
    });
    req.once('timeout', () => req.destroy());
    req.once('error', () => resolve(false));
  });
}

function defaultStart(kind: DriverKind, cwd: string): string | undefined {
  const file = join(cwd, 'package.json');
  if (!existsSync(file)) return undefined;
  const scripts = JSON.parse(readFileSync(file, 'utf-8')).scripts ?? {};
  const name = kind === 'web' ? 'dev' : 'start';
  return typeof scripts[name] === 'string' ? `npm run ${name}` : undefined;
}

function collectLines(child: ChildProcess): string[] {
  const lines: string[] = [];
  const take = (chunk: Buffer) => {
    lines.push(...chunk.toString().split('\n').filter((l) => l.trim() !== ''));
    lines.splice(0, Math.max(0, lines.length - LAST_LINES));
  };
  child.stdout?.on('data', take);
  child.stderr?.on('data', take);
  return lines;
}

async function waitReady(
  child: ChildProcess, port: number, health: string, readyMs: number, lines: string[],
): Promise<void> {
  let exited: string | null = null;
  child.once('exit', (code, signal) => { exited = `exit code ${code ?? signal}`; });
  const deadline = Date.now() + readyMs;
  while (Date.now() < deadline) {
    if (exited) throw new JourneyDriverError('ready', `app stopped early (${exited})`, lines);
    if (await healthy(port, health)) return;
    await sleep(POLL_MS);
  }
  throw new JourneyDriverError('ready', `no answer within ${readyMs} ms`, lines);
}

async function waitPortFree(port: number): Promise<void> {
  const deadline = Date.now() + STOP_WAIT_MS;
  while (Date.now() < deadline) {
    if (!(await accepts(port))) return;
    await sleep(100);
  }
  throw new JourneyDriverError('stop', `port ${port} still accepts connections`);
}

async function startApp(
  config: DriverConfig, port: number, env: NodeJS.ProcessEnv, onSpawn: (c: ChildProcess) => void,
): Promise<void> {
  const { kind, cwd, setting } = config;
  const start = setting?.start ?? defaultStart(kind, cwd);
  if (!start) {
    throw new JourneyDriverError('start', `no start command found; set journeys.drivers.${kind}.start`);
  }
  const child = spawn(start.replaceAll('{port}', String(port)), {
    cwd, env, shell: true, detached: process.platform !== 'win32', windowsHide: true,
  });
  onSpawn(child);
  const lines = collectLines(child);
  const failed = new Promise<never>((_, reject) => {
    child.once('error', (e) => reject(new JourneyDriverError('start', e.message, lines)));
  });
  const health = setting?.health ?? (kind === 'api' ? '/health' : '/');
  const ready = waitReady(child, port, health, setting?.readyMs ?? DEFAULT_READY_MS, lines);
  await Promise.race([ready, failed]);
}

async function stopApp(child: ChildProcess | undefined, port: number | null): Promise<void> {
  if (port === null) return;
  killTree(child?.pid);
  await waitPortFree(port);
}

/** Runs `run` against a started app and always stops it, frees the port and removes the scratch folder. */
export async function withDriver<T>(
  config: DriverConfig,
  run: (ctx: DriverContext) => Promise<T>,
): Promise<T> {
  const dir = mkdtempSync(join(tmpdir(), 'nativ-journey-'));
  const port = config.kind === 'cli' ? null : await findFreePort();
  const url = port === null ? null : `http://127.0.0.1:${port}`;
  let child: ChildProcess | undefined;
  const lastResort = () => killTree(child?.pid);
  process.on('exit', lastResort);
  try {
    if (port !== null) {
      const env = {
        ...buildVerifyEnv(config.verifyEnv),
        PORT: String(port), NATIV_JOURNEY_URL: url as string, NATIV_JOURNEY_DIR: dir,
      };
      await startApp(config, port, env, (c) => { child = c; });
    }
    try {
      return await run({ port, url, dir });
    } catch (e) {
      if (e instanceof JourneyDriverError) throw e;
      throw new JourneyDriverError('run', e instanceof Error ? e.message : String(e));
    }
  } catch (e) {
    if (e instanceof JourneyDriverError) {
      e.port = port;
      e.dir = dir;
    }
    throw e;
  } finally {
    try {
      await stopApp(child, port);
    } finally {
      process.off('exit', lastResort);
      rmSync(dir, { recursive: true, force: true });
    }
  }
}
