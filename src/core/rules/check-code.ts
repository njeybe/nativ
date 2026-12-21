import { redactSecrets } from '../../modules/state/index.js';
import { tokenize } from './js-tokens.js';
import { scriptText } from './rule-files.js';
import type { RuleCheck, RuleHit } from './rule-types.js';

export const checkCode: RuleCheck = ({ files, rule, source }) => {
  const patterns = rule.forbid!.map((what) => ({ what, tokens: tokenize(what) }));
  const hits: RuleHit[] = [];
  for (const file of files) {
    const raw = source.read(file);
    if (!raw) continue;
    const lines = raw.split('\n');
    const code = tokenize(scriptText(file, raw));
    code.forEach(({ line }, i) => {
      const match = patterns.find(({ tokens }) => tokens.every(({ kind, text }, j) =>
        code[i + j]?.kind === kind && code[i + j].text === text));
      if (!match) return;
      const text = redactSecrets(lines[line - 1]).trim().replace(/\s+/g, ' ');
      const what = redactSecrets(match.what);
      hits.push({ file, line, text, what, message: 'uses ' + what });
    });
  }
  return hits;
};
