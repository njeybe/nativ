import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline/promises';
import { refuseHeadless } from '../modules/gate/index.js';
import { formatFinding, loadRuleEngine, type RuleReport } from '../modules/guards/index.js';
import { settingsWrite } from '../modules/settings/index.js';
import { resolveGitMainRoot, resolveMainRoot, resolvePerson } from '../modules/state/index.js';

type Engine = Awaited<ReturnType<typeof loadRuleEngine>>;

interface Options {
  files?: string;
  rule?: string;
  json?: boolean;
  accept?: boolean;
  reason?: string;
}

function printReport(engine: Engine, root: string, report: RuleReport | null, json?: boolean) {
  const { rules, open, stale, notes } = report ?? { rules: [], open: [], stale: [], notes: [] };
  const findings = open.map(engine.toFinding);
  if (json) {
    console.log(JSON.stringify({ rules, findings, stale, notes }, null, 2));
    return;
  }
  if (!report) {
    console.log(`No project rules are on. Add them under rules in ${settingsWrite.projectConfigPath(root)}.`);
  }
  for (const r of rules) {
    console.log(`${r.id} ${r.check} ${r.mode}  ${r.files} files  ${r.open} open  ${r.accepted} accepted`);
  }
  for (const finding of findings) console.log(formatFinding(finding).join('\n'));
  for (const note of notes) console.log(note);
  if (stale.length) {
    const subject = stale.length === 1 ? '1 baseline entry no longer matches'
      : `${stale.length} baseline entries no longer match`;
    console.log(`${subject} the code. The owner can drop them with nativ check rules --accept.`);
  }
}

async function review(engine: Engine, root: string, report: RuleReport | null, { reason, json }: Options) {
  const say = json ? console.error : console.log;
  if (!report || (!report.open.length && !report.stale.length)) {
    say('Nothing to accept.');
    return true;
  }
  const count = report.open.length;
  const old = report.stale.length;
  const hits = count === 1 ? '1 finding' : `${count} findings`;
  const entries = old === 1 ? '1 old entry' : `${old} old entries`;
  const terminal = readline.createInterface({ input: process.stdin, output: json ? process.stderr : process.stdout });
  try {
    const answer = await terminal.question(`Accept ${hits} as the baseline and drop ${entries}? [y/N] `);
    if (!/^y(es)?$/i.test(answer.trim())) return false;
  } finally {
    terminal.close();
  }
  engine.acceptFindings(root, report, { by: resolvePerson(root), reason, at: new Date().toISOString() });
  say(`Saved baseline to ${engine.baselinePath(root)}.`);
  return true;
}

export async function runCheckRules(targetDir = process.cwd(), options: Options = {}) {
  if (options.accept && refuseHeadless('nativ check rules --accept')) return;
  try {
    if (options.reason !== undefined && !options.accept) throw new Error('--reason requires --accept.');
    const engine = await loadRuleEngine();
    const checkout = engine.checkoutRoot(targetDir);
    const gitRoot = fs.existsSync(path.join(checkout, '.git')) ? resolveGitMainRoot(checkout) : null;
    const root = gitRoot ?? resolveMainRoot(checkout);
    const rules = engine.loadRules(root);
    const only = options.rule;
    const ids = rules.map((rule) => rule.id);
    if (only !== undefined && !ids.includes(only)) {
      throw new Error(`Unknown rule "${only}". Available rules: ${ids.join(', ') || 'none'}.`);
    }
    const targets = options.files?.split(',').map((file) => file.trim()).filter(Boolean);
    if (targets && !targets.length) throw new Error('--files needs at least one file, folder or glob.');
    const entries = engine.loadBaseline(root);
    const report = engine.runProjectRules(checkout, { rules, entries, only, targets });
    printReport(engine, root, report, options.json);
    if (options.accept && await review(engine, root, report, options)) return;
    if (report?.open.some((hit) => hit.rule.mode === 'block')) process.exitCode = 1;
  } catch (error) {
    console.error((error as Error).message.replace(/[\r\n]+/g, ' '));
    process.exitCode = 1;
  }
}
