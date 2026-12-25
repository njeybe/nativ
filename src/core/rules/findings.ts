import { SHIPPED_RULES, type ShippedKind } from './catalog.js';
import type { RuleFinding } from './rule-types.js';

const MAX_SHOWN = 10;

interface Where {
  file?: string;
  line?: number;
  message: string;
}

export function shippedFinding(kind: ShippedKind, mode: 'warn' | 'block', where: Where): RuleFinding {
  const rule = SHIPPED_RULES[kind];
  const { file, line, message } = where;
  return { rule: rule.id, mode, file, line, message, reason: rule.reason, fix: rule.fix };
}

/** The tag at the end of a finding line: `[NATIV-SHAPE-001, warn]`. */
export function shippedTag(kind: ShippedKind, mode: 'warn' | 'block'): string {
  return `[${SHIPPED_RULES[kind].id}, ${mode}]`;
}

/** One line per distinct rule, in catalog order. */
export function shippedHelp(kinds: ShippedKind[]): string[] {
  const wanted = new Set(kinds);
  return (Object.keys(SHIPPED_RULES) as ShippedKind[])
    .filter((kind) => wanted.has(kind))
    .map((kind) => `  ${SHIPPED_RULES[kind].id}: ${SHIPPED_RULES[kind].reason} ${SHIPPED_RULES[kind].fix}`);
}

function place(finding: RuleFinding): string {
  if (!finding.file) return '';
  if (finding.line === undefined) return finding.file;
  return `${finding.file}:${finding.line}`;
}

/** The lines of one finding: what and where, why, what to do, and the path when there is one. */
export function formatFinding(finding: RuleFinding): string[] {
  const head = [finding.rule, place(finding), finding.message, `[${finding.mode}]`];
  const lines = [head.filter(Boolean).join('  '), finding.reason, finding.fix];
  if (finding.path?.length) lines.push(`Path: ${finding.path.join(' -> ')}`);
  return lines;
}

const plural = (count: number, one: string) => `${count} ${one}${count === 1 ? '' : 's'}`;

function group(head: string, findings: RuleFinding[]): string[] {
  if (findings.length === 0) return [];
  const shown = findings.slice(0, MAX_SHOWN).map((f) => formatFinding(f).join('\n'));
  const more = findings.length - MAX_SHOWN;
  const tail = more > 0 ? [`...and ${more} more: nativ check rules`] : [];
  return [[head, ...shown, ...tail].join('\n\n')];
}

/** The text for project-rule findings, blocking first; empty when there are none. */
export function formatRuleFindings(findings: RuleFinding[]): string {
  const blocking = findings.filter((f) => f.mode === 'block');
  const warnings = findings.filter((f) => f.mode === 'warn');
  const must = `Project rules: ${plural(blocking.length, 'finding')} must be fixed before this task `
    + 'can pass. Fix the code; only the owner changes a rule.';
  const warn = `Project rules: ${plural(warnings.length, 'warning')}. Verification is not affected.`;
  return [...group(must, blocking), ...group(warn, warnings)].join('\n\n');
}
