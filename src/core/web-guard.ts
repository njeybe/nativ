/**
 * nativ · Web guard. Refuses a WebSearch query or WebFetch URL that carries a mechanical leak:
 * a secret, the project's name, a tracked path, pasted text or a private host.
 * It cannot catch a paraphrase of project content; that stays a convention in the agent's guide.
 */

import { execText, resolveState, statePath } from '../modules/state/index.js';
import fs from 'node:fs';
import path from 'node:path';
import { redactSecrets } from './redact.js';

export type WebCheck = 'secret' | 'length' | 'identity' | 'path' | 'host';
export type WebGuardResult = { allow: true; note?: string } | { allow: false; check: WebCheck; message: string };

export interface WebGuardDeps {
  /** Replaces the project terms (tests). */
  terms?: string[];
  /** Replaces `git ls-files` (tests). */
  trackedFiles?: string[];
  /** Replaces the git runner; returns null when git fails (tests). */
  git?: (root: string, args: string[]) => string | null;
}

const MAX_QUERY = 300;
const MAX_URL = 500;
const MIN_TERM = 4;
const PRIVATE_SUFFIXES = ['.local', '.internal', '.lan', '.home'];
const IPV4 = /^\d{1,3}(\.\d{1,3}){3}$/;
const ABSOLUTE_PATH = /(?:^|[\s"'`(=])(?:[A-Za-z]:[\\/]|\/home\/|\/Users\/)/;

interface WebGuardConfig {
  off: boolean;
  extraTerms: string[];
  allowTerms: string[];
  defaulted: boolean;
}

function strings(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((v): v is string => typeof v === 'string' && v.trim() !== '');
}

type JsonRead = { ok: true; value: Record<string, unknown> } | { ok: false; missing: boolean };

function readJson(file: string): JsonRead {
  try {
    const text = fs.readFileSync(file, 'utf8').replace(/^﻿/, '');
    return { ok: true, value: JSON.parse(text) as Record<string, unknown> };
  } catch {
    return { ok: false, missing: !fs.existsSync(file) };
  }
}

/** An unreadable config uses the default (guard on, no extra terms) and says so in `defaulted`. */
function loadConfig(root: string): WebGuardConfig {
  const read = readJson(statePath(resolveState(root), 'config'));
  if (!read.ok) return { off: false, extraTerms: [], allowTerms: [], defaulted: !read.missing };
  const raw = read.value.webGuard;
  if (raw === 'off') return { off: true, extraTerms: [], allowTerms: [], defaulted: false };
  const obj = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const extraTerms = strings(obj.extraTerms);
  return { off: false, extraTerms, allowTerms: strings(obj.allowTerms), defaulted: false };
}

function gitOrNull(root: string, args: string[]): string | null {
  try {
    const opts = { cwd: root, timeout: 2000, encoding: 'utf8' as const, stdio: ['ignore', 'pipe', 'ignore'] as ('ignore' | 'pipe')[] };
    return execText('git', args, opts).trim();
  } catch {
    return null;
  }
}

// Git failed: read the same values from .git/config so the terms are never silently empty.
function gitConfigText(root: string): string {
  try {
    return fs.readFileSync(path.join(root, '.git', 'config'), 'utf8');
  } catch {
    return '';
  }
}

function configValue(text: string, key: string): string {
  const match = text.match(new RegExp(`^\\s*${key}\\s*=\\s*(.+?)\\s*$`, 'mi'));
  return match ? match[1] : '';
}

function gitSetting(root: string, key: string, fsKey: string): string {
  const out = gitOrNull(root, ['config', '--get', key]);
  return out ?? configValue(gitConfigText(root), fsKey);
}

function remoteTerms(url: string): string[] {
  const parts = url.replace(/\.git$/, '').split(/[/:]/);
  return parts.slice(-2);
}

function projectTerms(root: string, config: WebGuardConfig): string[] {
  const pkgRead = readJson(path.join(root, 'package.json'));
  const name = pkgRead.ok ? pkgRead.value.name : undefined;
  const pkg = typeof name === 'string' ? [name, name.replace(/^@[^/]+\//, '')] : [];
  const remote = remoteTerms(gitSetting(root, 'remote.origin.url', 'url'));
  const user = [gitSetting(root, 'user.name', 'name'), gitSetting(root, 'user.email', 'email')];
  const all = [...pkg, ...remote, path.basename(root), ...user, ...config.extraTerms];
  const allowed = new Set(config.allowTerms.map((t) => t.toLowerCase()));
  const kept = all.filter((t) => t.length >= MIN_TERM && !allowed.has(t.toLowerCase()));
  return [...new Set(kept)];
}

// null means git failed, so the caller falls back to the file system.
function trackedFiles(root: string, run: NonNullable<WebGuardDeps['git']>): string[] | null {
  const out = run(root, ['ls-files', '-z']);
  if (out === null) return null;
  return out ? out.split('\0').filter(Boolean) : [];
}

function existsUnderRoot(root: string, token: string): boolean {
  if (path.isAbsolute(token) || token.split('/').includes('..')) return false;
  return fs.existsSync(path.join(root, token));
}

function decode(text: string): string {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
}

function escapeRegex(term: string): string {
  return term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function hasTerm(text: string, terms: string[]): boolean {
  return terms.some((term) => {
    const word = new RegExp(`(?<![A-Za-z0-9])${escapeRegex(term)}(?![A-Za-z0-9])`, 'i');
    return word.test(text);
  });
}

function pathTokens(text: string): string[] {
  const unified = text.split('\\').join('/');
  const tokens = unified.split(/[\s"'`()<>,;?&=#]+/);
  return tokens.map((t) => t.replace(/^(\.?\/)+/, '').replace(/\/+$/, '')).filter((t) => t.includes('/'));
}

function isTrackedPath(token: string, files: string[]): boolean {
  if (files.includes(token)) return true;
  const segments = token.split('/').length;
  return segments >= 2 && files.some((f) => f.startsWith(`${token}/`));
}

function leaksPath(text: string, files: string[] | null, root: string): boolean {
  if (ABSOLUTE_PATH.test(text)) return true;
  if (files === null) return pathTokens(text).some((t) => existsUnderRoot(root, t));
  return pathTokens(text).some((token) => isTrackedPath(token, files));
}

function urlPathPart(text: string): string {
  try {
    return decode(new URL(text).pathname);
  } catch {
    return '';
  }
}

function isPrivateHost(host: string): boolean {
  const name = host.toLowerCase().replace(/\.$/, '');
  if (name === 'localhost' || name.startsWith('[') || IPV4.test(name)) return true;
  if (!name.includes('.')) return true;
  return PRIVATE_SUFFIXES.some((suffix) => name.endsWith(suffix));
}

function badHost(url: string): boolean {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return true;
    return isPrivateHost(parsed.hostname);
  } catch {
    return true;
  }
}

function tooLong(text: string, isUrl: boolean): boolean {
  if (isUrl) return text.length > MAX_URL;
  return text.length > MAX_QUERY || /[\r\n]/.test(text);
}

function deny(check: WebCheck): WebGuardResult {
  const message = `nativ web guard: this search would send project details outside (${check}). `
    + 'Ask in generic terms: the library, version and error class only.';
  return { allow: false, check, message };
}

/** Returns allow, or the first check that failed. Never returns the text it judged. */
export function checkWebCall(
  root: string, toolName: string, input: unknown, deps: WebGuardDeps = {},
): WebGuardResult {
  const isUrl = toolName === 'WebFetch';
  if (!isUrl && toolName !== 'WebSearch') return { allow: true };
  const config = loadConfig(root);
  if (config.off) return { allow: true };
  const field = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
  const raw = isUrl ? field.url : field.query;
  if (typeof raw !== 'string') return { allow: true };
  const decoded = decode(raw);

  if (redactSecrets(raw) !== raw || redactSecrets(decoded) !== decoded) return deny('secret');
  if (tooLong(raw, isUrl)) return deny('length');
  const terms = deps.terms ?? projectTerms(root, config);
  if (hasTerm(raw, terms) || hasTerm(decoded, terms)) return deny('identity');
  const files = deps.trackedFiles ?? trackedFiles(root, deps.git ?? gitOrNull);
  const pathText = isUrl ? urlPathPart(raw) : decoded;
  if (leaksPath(pathText, files, root)) return deny('path');
  if (isUrl && badHost(raw)) return deny('host');
  if (!config.defaulted) return { allow: true };
  return { allow: true, note: 'config unreadable: default guard used' };
}
