// Single writer: only a state file's owner may write it. Today's other writers sit in a
// baseline that may only shrink. `--write-baseline` rewrites it.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const baselineFile = 'docs/architecture/single-writer-baseline.json';
const namesFile = 'src/modules/state/state-names.ts';
const STATE_MODULE = 'src/modules/state/';
// Owners by state name; the state module itself may write anything.
const OWNERS = {
  plan: ['src/modules/plan/plan-store.ts'],
  moduleMap: ['src/commands/plan-modules.ts'],
  escalations:['src/modules/governance/escalation-store.ts'],
  explanations: ['src/core/explain/store.ts'],
  config: ['src/modules/settings/settings-write.ts'],
  rulesBaseline: ['src/core/rules/rule-baseline.ts'],
  baselineHistory: ['src/core/rules/baseline-history.ts'],
  checkProofs: ['src/core/packs/pack-proof.ts'],
  proofArtifacts: ['src/core/acceptance/journey-artifacts.ts'],
  learnings: ['src/core/learnings.ts'],
  skillMap: ['src/core/skills/skill-map.ts'],
  planChanges: ['src/core/plan-changes.ts'],
  ownerShadow: ['src/core/owner-profile.ts'],
  dbSchema: ['src/governor/patch-applier.ts'],
  apiContracts: ['src/governor/patch-applier.ts'],
  auditLog: ['src/governor/patch-applier.ts'],
  context: ['src/core/setup/project-seed.ts'],
  uiSpecs: ['src/core/setup/project-seed.ts'],
  subagentsDir: ['src/core/setup/project-seed.ts'],
  tasteDir: ['src/core/setup/project-seed.ts'],
  telemetry: ['src/core/telemetry.ts'],
  providerState: ['src/providers/access.ts'],
  eventsDir: ['src/core/activity/event-log.ts'],
  stop: ['src/core/stop-flag.ts'],
  stopNudges: ['src/core/hooks/stop-guard.ts'],
  benchmarkReport: ['src/tools/bench.ts'],
  eventsPruneStamp: ['src/commands/hook-event.ts'],
  attention: ['src/core/attention.ts'],
  delegation: ['src/core/delegation.ts'],
  conversations: ['src/core/hooks/conversation-map.ts'],
  claims: ['src/core/hooks/file-claims.ts'],
  inboxDir: ['src/core/inbox.ts'],
  archiveDir: ['src/core/milestone-archive.ts'],
  notifyState: ['src/core/notify.ts'],
  reviewDigest: ['src/core/review-digest.ts'],
  reviewBulk: ['src/core/review/bulk.ts'],
  reviewLock: ['src/core/review/review-run.ts'],
  scorecardLock: ['src/core/scorecard/rollup.ts'],
  ledger: ['src/core/task-ledger.ts'],
  judgements: ['src/core/evals/judge.ts'],
  ratings: ['src/core/evals/ratings.ts'],
  logsDir: ['src/core/verifier/output-digest.ts'],
  proofs: ['src/core/acceptance/proof-store.ts'],
  modelsCache: ['src/providers/discovery.ts'],
  runsDir: ['src/runner/agent-supervisor.ts'],
  queue: ['src/runner/orchestrator.ts'],
  queueLock: ['src/runner/orchestrator.ts'],
  transcriptsDir: ['src/runner/transcript.ts'],
  cards: ['src/core/cards.ts'],
  grants: ['src/core/grants.ts'],
  migration: ['src/app/migrate.ts'],
  canaries: ['src/core/canaries.ts'],
  planAgreement: ['src/core/plan-agreement.ts'],
  answers: ['src/core/questions.ts'],
  prodAudit: ['src/server/routes/db-routes.ts'],
  merges: ['src/core/jobs/merge-records.ts'],
  testReviews: ['src/core/verifier/test-review-store.ts'],
};
const WRITE_CALLS = [
  'writeFileSync', 'writeFile', 'appendFileSync', 'appendFile', 'renameSync', 'rename',
  'copyFileSync', 'rmSync', 'unlinkSync', 'writeJsonAtomicSync', 'savePlan', 'saveTelemetry',
];
const WRITE_RE = new RegExp(String.raw`\b(${WRITE_CALLS.join('|')})\s*\(`);

function tracked(spec) {
  const out = execFileSync('git', ['ls-files', '--', spec], { cwd: root, encoding: 'utf8' });
  return out.split('\n').filter(Boolean);
}

const readText = (file) => fs.readFileSync(path.join(root, file), 'utf8');

// Reads each catalogue entry: name, relative path, and whether it is a folder.
function catalogue() {
  const entries = [];
  const re = /^\s{2}(\w+): (?:state|settings)\('\w+', '([^']+)'(, true)?\)/gm;
  for (const m of readText(namesFile).matchAll(re)) {
    entries.push({ name: m[1], rel: m[2], isDir: Boolean(m[3]) });
  }
  return entries;
}

const entries = catalogue();
assert.ok(entries.length > 30, 'state catalogue parsed');

// Code lines only: comments, console output and lines marked as allowed literals do not count.
function codeOnly(text) {
  return text.split('\n').filter((line) => {
    const code = line.trim();
    if (code.startsWith('//') || code.startsWith('*') || code.startsWith('/*')) return false;
    if (/\bconsole\.\w+\(/.test(line)) return false;
    return !line.includes('nativ-allow-state-literal');
  }).join('\n');
}

// A catalogue name counts as a statePath( argument or a const value, so aliases are caught.
function namesState(text, name) {
  const q = `[\\x27"\\x60]${name}[\\x27"\\x60]`;
  const call = new RegExp(`statePath\\([^\\n]*${q}`);
  const constant = new RegExp(`\\bconst\\s+\\w+(?:\\s*:\\s*\\w+)?\\s*=\\s*${q}`);
  return call.test(text) || constant.test(text);
}

function referencedNames(raw) {
  const found = [];
  const text = codeOnly(raw);
  const usesStatePath = /statePath[(]/.test(text);
  for (const e of entries) {
    const viaName = usesStatePath && namesState(text, e.name);
    const dotted = e.rel.replace(/\./g, '\\.');
    // Only a quoted path counts; text with spaces is prose, such as an error message.
    const viaFile = !e.isDir && !e.rel.includes('*')
      && new RegExp(`[\\x27"\\x60](?:[^\\x27"\\x60\\s]*/)?${dotted}[\\x27"\\x60]`).test(text);
    if (viaName || viaFile) found.push(e.name);
  }
  return found;
}

const current = new Set();
const files = tracked('src').filter((f) => f.endsWith('.ts') && !f.startsWith(STATE_MODULE));
for (const file of files) {
  const text = readText(file);
  if (!WRITE_RE.test(text)) continue;
  for (const name of referencedNames(text)) {
    if (OWNERS[name]?.includes(file)) continue;
    current.add(`${file} writes ${name}`);
  }
}
const sorted = [...current].sort();

if (process.argv.includes('--write-baseline')) {
  const body = { about: 'State writers outside their owner today. This list may only shrink.', writers: sorted };
  fs.writeFileSync(path.join(root, baselineFile), `${JSON.stringify(body, null, 2)}\n`);
  console.log(`wrote ${sorted.length} entries to ${baselineFile}`);
  process.exit(0);
}

assert.deepEqual(tracked(baselineFile), [baselineFile], 'single-writer-baseline.json must be git-tracked');
const baseline = new Set(JSON.parse(readText(baselineFile)).writers);
const added = sorted.filter((v) => !baseline.has(v));
const fixed = [...baseline].filter((v) => !current.has(v));
assert.deepEqual(added, [], `new writers outside the owner:\n${added.join('\n')}`);
assert.deepEqual(fixed, [], `fixed writers still in the baseline, remove them:\n${fixed.join('\n')}`);

// A second writer of migration is caught: the scan names it, and only the owner is exempt.
const rogue = "writeFileSync(statePath(loc, 'migration'), '{}');\n";
assert.ok(WRITE_RE.test(rogue), 'rogue text counts as a write');
assert.deepEqual(referencedNames(rogue), ['migration'], 'rogue text references migration');
assert.equal(OWNERS.migration.includes('src/app/rogue.ts'), false, 'a second writer is not an owner');

if (process.argv.includes('--strict')) {
  assert.deepEqual(sorted, [], `--strict: the baseline must be empty:\n${sorted.join('\n')}`);
}
console.log(`single writer ok (${sorted.length} baselined)`);
