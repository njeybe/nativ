// Fails when a source file, template or plugin text holds a state-path literal outside the state module.
// Usage: node tests/test-no-state-literals.mjs [file or folder ...]  (default: src)
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const STATE_MODULE = 'src/modules/state/';
const ALLOW_MARK = 'nativ-allow-state-literal';
const SOURCE_EXT = /\.(ts|tsx|js|mjs)$/;
const STATE_FILES = [
  'master_plan.json', 'db_schema.json', 'api_contracts.json', 'ui_specs.md', 'context.md',
  'codebase_map.md', 'code_style.json', 'learnings.json', 'escalation.json', '.governor_ledger.json',
  'plan_changes.json', 'telemetry.json', 'audit_log.jsonl', 'review_digest.json',
];
const STRING_RE = /(['"`])((?:\.|(?!\1).)*)\1/g;

// A literal is a state path when it is a bare name or a path segment, not prose or a glob.
export function isStateLiteral(text) {
  if (/\s/.test(text) || text.includes('*')) return false;
  const parts = text.split(/[\/]/);
  if (parts.some((p) => p === '.ai' || p === '.nativ')) return true;
  return parts.some((p) => STATE_FILES.includes(p));
}

export function findLiterals(source) {
  const hits = [];
  source.split('\n').forEach((line, i) => {
    const code = line.trim();
    if (code.startsWith('//') || code.startsWith('*') || line.includes(ALLOW_MARK)) return;
    for (const m of line.matchAll(STRING_RE)) {
      if (isStateLiteral(m[2])) hits.push({ line: i + 1, text: m[2] });
    }
  });
  return hits;
}

function listFiles(args) {
  const out = execFileSync('git', ['ls-files', '--', ...args], { cwd: root, encoding: 'utf8' });
  return out.split('\n').filter((f) => SOURCE_EXT.test(f) && !f.startsWith(STATE_MODULE));
}

// Existing hard-coded folder names in shipped text; the counts may only shrink.
const TEXT_BASELINE = {
  'plugin/agents/architect.md': 14,
  'plugin/agents/documenter.md': 4,
  'plugin/agents/explorer.md': 7,
  'plugin/agents/researcher.md': 3,
  'plugin/agents/verifier.md': 4,
  'plugin/agents/worker.md': 3,
  'plugin/skills/nativ/SKILL.md': 12,
  'templates/.claudeignore': 2,
  'templates/AGENTS.md': 10,
  'templates/GEMINI.md': 13,
  'templates/claude-agents/architect.md': 11,
  'templates/claude-agents/documenter.md': 1,
  'templates/claude-agents/explorer.md': 5,
  'templates/claude-agents/researcher.md': 1,
  'templates/claude-agents/verifier.md': 2,
  'templates/claude-agents/worker.md': 1,
  'templates/dot-ai/context.md': 4,
  'templates/dot-ai/subagents/architect.md': 13,
  'templates/dot-ai/subagents/backend.md': 2,
  'templates/dot-ai/subagents/database.md': 3,
  'templates/dot-ai/subagents/db-migration.md': 2,
  'templates/dot-ai/subagents/devops-agent.md': 2,
  'templates/dot-ai/subagents/flutter-developer.md': 6,
  'templates/dot-ai/subagents/frontend.md': 9,
  'templates/dot-ai/subagents/qa-tester.md': 2,
  'templates/dot-ai/subagents/security-auditor.md': 1,
  'templates/dot-ai/ui_specs.md': 4,
};
const TEXT_RE = /(^|[^A-Za-z0-9_])\.(ai|nativ)\//;

export function countTextLiterals(text) {
  return text.split('\n').filter((line) => TEXT_RE.test(line)).length;
}

function checkShippedText() {
  const out = execFileSync('git', ['ls-files', '--', 'templates', 'plugin'], { cwd: root, encoding: 'utf8' });
  const problems = [];
  for (const file of out.split('\n').filter(Boolean)) {
    if (/\.(png|svg|woff2?|ico)$/.test(file)) continue;
    const count = countTextLiterals(readFileSync(path.join(root, file), 'utf8'));
    const allowed = TEXT_BASELINE[file] ?? 0;
    if (count > allowed) problems.push(`${file}: ${count} lines with state folder literals, allowed ${allowed}`);
  }
  return problems;
}

function main() {
  const args = process.argv.slice(2);
  const files = listFiles(args.length ? args : ['src']);
  const problems = args.length ? [] : checkShippedText();
  for (const file of files) {
    const source = readFileSync(path.join(root, file), 'utf8');
    for (const hit of findLiterals(source)) problems.push(`${file}:${hit.line} "${hit.text}"`);
  }
  if (problems.length) {
    console.error(`State-path literals outside the state module:\n${problems.join('\n')}`);
    process.exit(1);
  }
  console.log(`no-state-literals: ${files.length} files clean.`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
