import { readFileSync } from 'node:fs';
import { win32 } from 'node:path';
import { settingsWrite } from '../../modules/settings/index.js';
import { tokenize } from './js-tokens.js';
import type { ProjectRule, RuleCheckName } from './rule-types.js';

const common = ['id', 'check', 'mode', 'files', 'except', 'reason', 'fix'];
const fields: Record<RuleCheckName, string[]> = {
  imports: ['forbid', 'allow', 'allowTypeImports'],
  cycles: [],
  code: ['forbid'],
  'raw-sql': [],
  'db-tables': [],
  'design-tokens': [],
  modules: [],
  exports: [],
};
export const RULE_CHECKS = Object.keys(fields) as RuleCheckName[];

function invalid(field: string, problem: string): never {
  throw new Error('Setting rules' + field + ' ' + problem + '.');
}

function patterns(raw: unknown, field: string): string[] {
  const kind = field.endsWith('.files') || field.endsWith('.except') ? 'file' : 'import';
  const problem = 'must be a list of ' + kind + ' patterns';
  if (!Array.isArray(raw) || !raw.length) invalid(field, problem);
  return Array.from(raw, (entry) => {
    if (typeof entry !== 'string') invalid(field, problem);
    const value = entry.trim().replaceAll('\\', '/').replace(/^(?:\.\/)+/, '');
    if (!value || value === '.' || win32.isAbsolute(value) || /[{[!]/.test(value) || value.includes('..')) {
      invalid(field, problem);
    }
    return value;
  });
}

function description(value: unknown, field: string): string {
  if (typeof value !== 'string' || !value.trim() || value.length > 300) {
    invalid(field, 'must be non-empty text of at most 300 characters');
  }
  return value.trim();
}

function importSettings(rule: ProjectRule, raw: Record<string, unknown>, at: string): void {
  if (('forbid' in raw) === ('allow' in raw)) invalid(at + 'forbid', 'must be set exactly when allow is absent');
  const key = 'allow' in raw ? 'allow' : 'forbid';
  rule[key] = patterns(raw[key], at + key);
  if ('allowTypeImports' in raw && typeof raw.allowTypeImports !== 'boolean') {
    invalid(at + 'allowTypeImports', 'must be true or false');
  }
  rule.allowTypeImports = raw.allowTypeImports === true;
}

export function parseRules(raw: unknown): ProjectRule[] {
  if (raw === undefined) return [];
  if (!Array.isArray(raw)) invalid('', 'must be a list');
  const seen = new Set<string>();
  return Array.from(raw, (entry, index) => {
    const prefix = '[' + index + ']';
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) invalid(prefix, 'must be an object');
    const at = prefix + '.';
    const { id, check } = entry;
    if (typeof id !== 'string' || !/^[A-Z0-9]+(?:-[A-Z0-9]+)*-\d{3}$/.test(id)) {
      invalid(at + 'id', 'must use capital letters and digits in groups followed by a three-digit number');
    }
    if (/^NATIV-(SHAPE|CONFIG|STYLE|API|UI)-/.test(id)) invalid(at + 'id', 'uses a reserved area');
    if (seen.has(id)) invalid(at + 'id', 'duplicates ' + id);
    seen.add(id);
    const name = RULE_CHECKS.find((key) => key === check);
    if (!name) invalid(at + 'check', 'must be one of ' + RULE_CHECKS.join(', '));
    for (const key of Object.keys(entry)) {
      if (!common.includes(key) && !fields[name].includes(key)) invalid(at + key, 'is unknown');
    }
    const mode = 'mode' in entry ? entry.mode : 'warn';
    if (!['off', 'warn', 'block'].includes(mode)) invalid(at + 'mode', 'must be off, warn or block');
    const rule: ProjectRule = {
      id, check: name, mode,
      files: patterns(entry.files, at + 'files'),
      except: 'except' in entry ? patterns(entry.except, at + 'except') : [],
      reason: description(entry.reason, at + 'reason'),
      fix: description(entry.fix, at + 'fix'),
    };
    if (name === 'imports') importSettings(rule, entry, at);
    if (name === 'code') {
      const field = at + 'forbid';
      if (!Array.isArray(entry.forbid) || !entry.forbid.length) invalid(field, 'must be a list of code snippets');
      rule.forbid = Array.from(entry.forbid, (value, i) => {
        if (typeof value !== 'string' || !tokenize(value).length) invalid(field + '[' + i + ']', 'has no code in it');
        return value;
      });
    }
    return rule;
  });
}

export function loadRules(root: string): ProjectRule[] {
  const path = settingsWrite.projectConfigPath(root);
  let config;
  try {
    config = JSON.parse(readFileSync(path, 'utf8'));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    if (error instanceof SyntaxError) invalid('', 'requires valid JSON in the project config');
    invalid('', 'could not be read from the project config');
  }
  if (!config || typeof config !== 'object' || Array.isArray(config)) invalid('', 'requires a config object');
  return parseRules(config.rules);
}
