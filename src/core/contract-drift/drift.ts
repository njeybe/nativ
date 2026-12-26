// Compares code with the API and UI contracts, and applies the off/warn/block gate.
import fs from 'node:fs';
import path from 'node:path';
import { matchesTarget, normalizeSlashes, resolveState, statePath } from '../../modules/state/index.js';
import type { CodeRoute, ContractRoute, DriftIssue, DriftReport } from './types.js';
import { extractCodeRoutes } from './code-routes.js';
import { readApiContract, readComponentMap } from './contract-read.js';
import { endsWithRoute, joinDisplayPath, joinRoutePath, methodsMatch } from './route-path.js';
import { shippedHelp, shippedTag } from '../rules/findings.js';
import { loadContractDriftSettings, modeForKind, type ContractDriftSettings } from './settings.js';
import { unreadBackends, unsupportedReason } from './unread-backends.js';

export interface DriftOptions {
  /** Only report drift in these files (task target files or changed files); skips missing routes. */
  scope?: string[];
  api?: boolean;
  ui?: boolean;
  settings?: ContractDriftSettings;
}

function ignoreMatcher(patterns: string[]): (method: string, p: string) => boolean {
  const rules = patterns.map((raw) => {
    const m = /^\s*([A-Za-z*]+)\s+(\/\S*)\s*$/.exec(raw);
    const pathPart = m ? m[2] : raw.trim();
    const glob = joinRoutePath(pathPart).split('*').map((s) => s.replace(/[.+?^${}()|[\]\\]/g, '\\$&'));
    return { method: m ? m[1].toUpperCase() : '*', re: new RegExp(`^${glob.join('.*')}$`) };
  });
  return (method, p) => rules.some((r) => methodsMatch(r.method, method) && r.re.test(joinRoutePath(p)));
}

function routeMatches(code: CodeRoute, contract: ContractRoute, base: string): boolean {
  if (!methodsMatch(code.method, contract.method)) return false;
  const cp = joinRoutePath(code.path);
  const plain = joinRoutePath(contract.path);
  const full = joinRoutePath(base, contract.path);
  if (cp === plain || cp === full) return true;
  return !code.mounted && endsWithRoute(full, cp);
}

const inScope = (scope: string[] | undefined, file: string) =>
  !scope || scope.some((t) => matchesTarget(normalizeSlashes(file), t));

function apiDrift(root: string, o: DriftOptions, s: ContractDriftSettings, report: DriftReport): void {
  const contract = readApiContract(statePath(resolveState(root), 'apiContracts'));
  if (!contract.ok) {
    report.api.reason = contract.reason;
    return;
  }
  const ignored = ignoreMatcher(s.ignore);
  const wanted = contract.value.routes.filter((r) => !ignored(r.method, r.path));
  const only = o.scope ? (rel: string) => inScope(o.scope, rel) : undefined;
  const code = extractCodeRoutes(root, only).filter((r) => !ignored(r.method, r.path));
  const base = contract.value.basePath;
  const unread = unreadBackends(root);
  report.api = { checked: true, codeRoutes: code.length, contractRoutes: wanted.length, matched: 0 };
  if (unread.length) report.api.notChecked = unread;
  if (!o.scope && !code.length && unread.length) {
    report.api.checked = false;
    report.api.reason = unsupportedReason(unread);
    return;
  }
  const served = new Set<ContractRoute>();
  for (const r of code) {
    const hits = wanted.filter((c) => routeMatches(r, c, base));
    hits.forEach((c) => served.add(c));
    if (hits.length) report.api.matched++;
    else if (inScope(o.scope, r.file)) {
      report.issues.push({
        kind: 'undocumented-route', file: r.file, line: r.line, method: r.method, path: r.path,
        message: `${r.method} ${r.path} (${r.file}:${r.line}) is served but not in the API contract`,
      });
    }
  }
  // A missing route may be served by code nativ cannot read, so it is not reported.
  if (o.scope || unread.length) return;
  for (const c of wanted.filter((w) => !served.has(w))) {
    const p = joinDisplayPath(base, c.path);
    report.issues.push({
      kind: 'missing-route', method: c.method, path: p,
      message: `${c.method} ${p}${c.id ? ` (${c.id})` : ''} is in the API contract but no code serves it`,
    });
  }
}

function componentFound(file: string, name: string): boolean {
  if (fs.statSync(file).isDirectory()) return true;
  const squash = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
  const last = name.split('.').pop() ?? name;
  if (squash(path.basename(file).replace(/\.[^.]+$/, '')) === squash(last)) return true;
  const text = fs.readFileSync(file, 'utf8');
  return new RegExp(`(?<![\\w$])${last.replace(/[$]/g, '\\$')}(?![\\w$])`).test(text);
}

function uiDrift(root: string, o: DriftOptions, report: DriftReport): void {
  const specFile = statePath(resolveState(root), 'uiSpecs');
  const map = readComponentMap(specFile);
  if (!map.ok) {
    report.ui.reason = map.reason;
    return;
  }
  report.ui = { checked: true, components: map.value.length };
  for (const e of map.value) {
    if (!inScope(o.scope, e.file)) continue;
    const abs = path.join(root, e.file);
    const where = `Component Map line ${e.specLine}`;
    if (!fs.existsSync(abs)) {
      report.issues.push({
        kind: 'ui-missing-file', file: e.file, component: e.component,
        message: `${e.component}: ${e.file} does not exist (${where})`,
      });
    } else if (!componentFound(abs, e.component)) {
      report.issues.push({
        kind: 'ui-missing-component', file: e.file, component: e.component,
        message: `${e.component} is not defined in ${e.file} (${where})`,
      });
    }
  }
}

export function checkContractDrift(root: string, o: DriftOptions = {}): DriftReport {
  const s = o.settings ?? loadContractDriftSettings(root);
  const report: DriftReport = {
    api: { checked: false, codeRoutes: 0, contractRoutes: 0, matched: 0 },
    ui: { checked: false, components: 0 },
    issues: [],
  };
  if (o.api !== false && s.api) apiDrift(root, o, s, report);
  else report.api.reason = 'skipped';
  if (o.ui !== false && s.ui) uiDrift(root, o, report);
  else report.ui.reason = 'skipped';
  return report;
}

export interface DriftGate {
  report: DriftReport;
  blocking: DriftIssue[];
  warnings: DriftIssue[];
}

/** Runs the check as a gate; null when every kind it would look at is off. */
export function contractDriftGate(root: string, o: Omit<DriftOptions, 'settings'> = {}): DriftGate | null {
  const s = loadContractDriftSettings(root);
  const missingOn = !o.scope && s.missingRoutes !== 'off';
  if (s.mode === 'off' && !missingOn) return null;
  const report = checkContractDrift(root, { ...o, settings: s });
  const blocking: DriftIssue[] = [];
  const warnings: DriftIssue[] = [];
  for (const issue of report.issues) {
    const mode = modeForKind(s, issue.kind);
    if (mode === 'block') blocking.push(issue);
    else if (mode === 'warn') warnings.push(issue);
  }
  return { report, blocking, warnings };
}

const MAX_SHOWN = 10;

export function formatDriftIssues(title: string, issues: DriftIssue[], mode: 'warn' | 'block'): string[] {
  if (!issues.length) return [];
  const tag = (i: DriftIssue) => ` ${shippedTag(i.kind, mode)}`;
  const lines = [
    `${title} (${issues.length}):`,
    ...issues.slice(0, MAX_SHOWN).map((i) => `  - ${i.message}${tag(i)}`),
  ];
  if (issues.length > MAX_SHOWN) lines.push(`  ... and ${issues.length - MAX_SHOWN} more (nativ contract diff)`);
  lines.push(...shippedHelp(issues.map((i) => i.kind)));
  return lines;
}

/** Short gate text: what blocks, then what only warns. */
export function formatDriftGate(gate: Pick<DriftGate, 'blocking' | 'warnings'>): string[] {
  return [
    ...formatDriftIssues('Contract drift (block)', gate.blocking, 'block'),
    ...formatDriftIssues('Contract drift (warn; does not block)', gate.warnings, 'warn'),
  ];
}
