import { redactSecrets } from '../../modules/state/index.js';
import { tokenize } from './js-tokens.js';
import { scriptText } from './rule-files.js';
import { sqlIn, tablesIn } from './sql-text.js';
import type { CheckInput, RuleCheck, RuleHit } from './rule-types.js';

function* statements({ files, source }: CheckInput) {
  for (const file of files) {
    const raw = source.read(file);
    if (!raw) continue;
    for (const { text, line } of sqlIn(tokenize(scriptText(file, raw)))) {
      const sql = text.trim().replace(/\s+/g, ' ');
      yield { file, line, sql, text: redactSecrets(sql).slice(0, 200) };
    }
  }
}

export const checkRawSql: RuleCheck = (input) => {
  const hits: RuleHit[] = [];
  for (const { file, line, text } of statements(input)) {
    hits.push({ file, line, text, what: text, message: 'holds raw SQL: ' + text.slice(0, 60) });
  }
  return hits;
};

export const checkDbTables: RuleCheck = (input) => {
  const hits: RuleHit[] = [];
  const tables = input.facts?.tables;
  if (!tables?.size) return hits;
  for (const { file, line, sql, text } of statements(input)) {
    for (const what of new Set(tablesIn(sql))) {
      if (tables.has(what)) continue;
      const message = 'table ' + what + ' is not in the database contract';
      hits.push({ file, line, text, what, message });
    }
  }
  return hits;
};
