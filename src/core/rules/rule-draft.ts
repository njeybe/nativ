import { createHash } from 'node:crypto';
import path from 'node:path';
import { isSecretPath, redactSecrets } from '../../modules/state/index.js';
import { parseRules } from './rule-config.js';
import { memoryFiles } from './rule-files.js';
import type { ProjectRule } from './rule-types.js';

export interface RuleExamples { pass: Record<string, string>; fail: Record<string, string> }
export interface RuleDraft { key: string; rule: ProjectRule; examples: RuleExamples }

export function ruleKey(rule: ProjectRule): string {
  const sorted = (list?: string[]) => [...new Set(list)].sort();
  const fields = [rule.check, sorted(rule.files), sorted(rule.except), sorted(rule.forbid),
    sorted(rule.allow), Boolean(rule.allowTypeImports)];
  return createHash('sha256').update(JSON.stringify(fields)).digest('hex');
}

export function describeRule(rule: ProjectRule): string {
  let text = `${rule.check} [${rule.mode}] in ${rule.files.join(', ')}`;
  if (rule.except.length) text += ' except ' + rule.except.join(', ');
  if (rule.forbid) text += ', forbid ' + rule.forbid.join(', ');
  if (rule.allow) text += ', allow ' + rule.allow.join(', ');
  if (rule.allowTypeImports) text += ', allow type imports';
  return text.replace(/\s+/g, ' ');
}

function object(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function files(raw: unknown, side: string): Record<string, string> {
  const field = 'examples.' + side;
  const entries = object(raw) ? Object.entries(raw) : [];
  if (!entries.length || entries.length > 5) throw new Error(field + ' needs 1 to 5 files.');
  const result = new Map<string, string>();
  for (const [name, text] of entries) {
    const file = path.posix.normalize(name.replaceAll('\\', '/'));
    if (!name.trim() || name.includes('..') || /^([a-z]:|\/)/i.test(file) || file === '.' ||
        file.endsWith('/') || isSecretPath(file) || result.has(file)) {
      throw new Error(field + ' needs distinct relative file paths without .. or secrets.');
    }
    if (typeof text !== 'string' || text.length > 2000) {
      throw new Error(field + ' needs text of at most 2000 characters per file.');
    }
    result.set(file, text);
  }
  return Object.fromEntries(result);
}

export function validateDraft(
  raw: unknown, id: string, count: (rule: ProjectRule, files: ReturnType<typeof memoryFiles>) => number,
):
  { ok: true; draft: RuleDraft } | { ok: false; reason: string } {
  try {
    if (!object(raw) || !object(raw.rule)) throw new Error('rule must be an object.');
    if (!object(raw.examples)) throw new Error('examples must contain pass and fail.');
    JSON.stringify(raw, (key, value) => {
      if (redactSecrets(key) !== key || (typeof value === 'string' && redactSecrets(value) !== value)) {
        throw new Error('Remove secrets from the rule and examples.');
      }
      return value;
    });
    const [rule] = parseRules([{ id, ...raw.rule }]);
    const examples = { pass: files(raw.examples.pass, 'pass'), fail: files(raw.examples.fail, 'fail') };
    const findings = (side: keyof RuleExamples) =>
      count(rule, memoryFiles(examples[side]));
    if (findings('pass')) throw new Error('examples.pass has findings.');
    if (!findings('fail')) throw new Error('examples.fail must have at least one finding.');
    return { ok: true, draft: { key: ruleKey(rule), rule, examples } };
  } catch (error) {
    return { ok: false, reason: (error as Error).message };
  }
}
