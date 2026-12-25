// nativ dev: contributor-only link of this clone into the nativ command and the Claude plugin.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import pc from 'picocolors';
import { cliEntryIn } from '../modules/state/index.js';

const PACKAGE_NAME = '@njeybe/nativ';
const SHIM_MARK = '// nativ dev link: imports the clone, undo with nativ dev unlink';

/** Test hooks: a fixed home, folder, command runner and output instead of the real ones. */
export interface DevDeps {
  home: string;
  cwd: string;
  run: (command: string, args: string[], cwd: string) => string;
  log: (line: string) => void;
}

export class DevError extends Error {}

function realRun(command: string, args: string[], cwd: string): string {
  return execFileSync(command, args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] });
}

function realDeps(): DevDeps {
  return { home: os.homedir(), cwd: process.cwd(), run: realRun, log: console.log };
}

function cloneCli(deps: DevDeps): string {
  const cli = cliEntryIn(deps.cwd);
  const pkgFile = path.join(deps.cwd, 'package.json');
  const isClone = fs.existsSync(pkgFile)
    && JSON.parse(fs.readFileSync(pkgFile, 'utf8')).name === PACKAGE_NAME
    && fs.existsSync(cli);
  if (!isClone) throw new DevError(`Run this from a ${PACKAGE_NAME} clone (package.json and bin/cli.js).`);
  return cli;
}

function pluginBin(deps: DevDeps): string {
  const file = path.join(deps.home, '.claude', 'plugins', 'installed_plugins.json');
  if (!fs.existsSync(file)) throw new DevError(`No Claude plugin list at ${file}.`);
  const plugins = JSON.parse(fs.readFileSync(file, 'utf8')).plugins ?? {};
  const key = Object.keys(plugins).find((k) => k.startsWith('nativ@'));
  const installs = key ? plugins[key] : [];
  const installPath = installs.at(-1)?.installPath;
  if (!installPath) throw new DevError('The nativ plugin is not installed in Claude.');
  return path.join(installPath, 'bin', 'nativ.mjs');
}

// Only a small file counts as a link: the published bundle contains the mark text in its body.
function isLinkFile(content: string, cli: string): boolean {
  if (content.length >= 2048) return false;
  if (content.split('\n', 1)[0] === SHIM_MARK) return true;
  return content.includes(pathToFileURL(cli).href) || content.includes(cli);
}

export function devLink(deps: DevDeps): void {
  const cli = cloneCli(deps);
  const bin = pluginBin(deps);
  if (!fs.existsSync(bin)) throw new DevError(`The plugin has no ${bin}.`);
  const release = `${bin}.release`;
  const current = fs.readFileSync(bin, 'utf8');
  const isShim = isLinkFile(current, cli);
  if (!isShim) fs.copyFileSync(bin, release);
  if (isShim && !fs.existsSync(release)) throw new DevError(`${bin} is a shim and ${release} is missing.`);
  deps.run('npm', ['link'], deps.cwd);
  fs.writeFileSync(bin, `${SHIM_MARK}\nimport ${JSON.stringify(pathToFileURL(cli).href)};\n`);
  deps.log(`Linked: nativ command and plugin hooks and MCP now run ${cli}`);
}

export function devUnlink(deps: DevDeps): void {
  cloneCli(deps);
  const bin = pluginBin(deps);
  const release = `${bin}.release`;
  if (fs.existsSync(release)) {
    fs.copyFileSync(release, bin);
    fs.rmSync(release);
  }
  deps.run('npm', ['unlink', '-g', PACKAGE_NAME], deps.cwd);
  deps.log('Unlinked: the published package and the plugin bundle are used again');
}

function commandSource(deps: DevDeps, cli: string): string {
  const root = deps.run('npm', ['root', '-g'], deps.cwd).trim();
  const installed = path.join(root, PACKAGE_NAME);
  if (!fs.existsSync(installed)) return 'not installed globally';
  const target = fs.realpathSync(installed);
  return target === fs.realpathSync(path.dirname(path.dirname(cli))) ? 'clone' : 'published';
}

export function devStatus(deps: DevDeps): void {
  const cli = cloneCli(deps);
  const bin = pluginBin(deps);
  const shimmed = fs.existsSync(bin) && isLinkFile(fs.readFileSync(bin, 'utf8'), cli);
  const plugin = shimmed ? 'clone' : 'bundle (published)';
  deps.log(`nativ command:   ${commandSource(deps, cli)}`);
  deps.log(`hooks:           ${plugin}`);
  deps.log(`MCP server:      ${plugin}`);
  deps.log(`plugin file:     ${bin}`);
}

function runWith(action: (deps: DevDeps) => void): void {
  try {
    action(realDeps());
  } catch (err) {
    if (!(err instanceof DevError)) throw err;
    console.error(pc.red(`✖ ${err.message}`));
    process.exitCode = 1;
  }
}

export const runDevLink = (): void => runWith(devLink);
export const runDevUnlink = (): void => runWith(devUnlink);
export const runDevStatus = (): void => runWith(devStatus);
