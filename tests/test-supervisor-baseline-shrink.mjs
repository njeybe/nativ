import { testHome } from './helpers/test-home.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { AgentSupervisor } from '../dist/runner/agent-supervisor.js';
import { baselinePath, loadBaseline, saveBaseline } from '../dist/core/rules/rule-baseline.js';
import { runProjectRules } from '../dist/core/rules/run-rules.js';

console.log('--- Supervisor baseline shrink after an automatic merge ---');

const git = (cwd, ...args) => execFileSync('git', args, { cwd, stdio: 'ignore' });
const file = 'src/services/user.ts';
const rule = {
  id: 'NATIV-ARCH-001', check: 'imports', mode: 'block', files: ['src/'], except: ['src/models/'],
  forbid: ['pg'], reason: 'Only models may import pg.', fix: 'Use the user model.',
};
const violation = "import { Pool } from 'pg';\n";
const clean = 'export const size = 1;\n';

// A project with one accepted violation; the fake runner fixes it in its worktree.
function createProject(taskId) {
  const repo = fs.realpathSync(fs.mkdtempSync(path.join(testHome, 'sup-shrink-')));
  git(repo, 'init', '-q');
  git(repo, 'config', 'user.email', 't@t.t');
  git(repo, 'config', 'user.name', 't');
  fs.writeFileSync(path.join(repo, '.gitignore'), '.ai/\n.worktrees/\n.nativ/\nmocks/\n');
  fs.mkdirSync(path.join(repo, 'src', 'services'), { recursive: true });
  fs.writeFileSync(path.join(repo, file), violation);
  git(repo, 'add', '-A');
  git(repo, 'commit', '-q', '-m', 'init');

  fs.mkdirSync(path.join(repo, '.nativ'));
  fs.writeFileSync(path.join(repo, '.nativ', 'config.json'), JSON.stringify({ rules: [rule] }));
  fs.mkdirSync(path.join(repo, '.ai', 'subagents'), { recursive: true });
  fs.writeFileSync(path.join(repo, '.ai', 'subagents', 'backend.md'), '# Backend Role Fixture\n', 'utf8');
  const plan = {
    projectName: 'supervisor-shrink', overallStatus: 'in_progress', activeMilestoneId: 'm1',
    lastUpdated: new Date().toISOString(),
    milestones: [{ id: 'm1', name: 'M', status: 'in_progress', tasks: [{
      id: taskId, title: 'Fix the violation in a run', assignedSubagent: 'backend', dependencies: [],
      status: 'in_progress', notes: '', targetFiles: [file], verificationCommand: 'node --version',
    }] }],
  };
  fs.writeFileSync(path.join(repo, '.ai', 'master_plan.json'), JSON.stringify(plan));

  const [hit] = runProjectRules(repo, { targets: [file] }).open;
  saveBaseline(repo, () => [{
    rule: rule.id, file, what: hit.what, text: hit.text, at: '2026-01-01T00:00:00.000Z', by: 'Owner',
  }]);

  const mocks = path.join(repo, 'mocks');
  fs.mkdirSync(mocks, { recursive: true });
  const fixer = path.join(mocks, 'fix.mjs');
  fs.writeFileSync(fixer, [
    "import fs from 'node:fs';",
    "import path from 'node:path';",
    `fs.writeFileSync(path.join(process.cwd(), ${JSON.stringify(file)}), ${JSON.stringify(clean)});`,
    "process.stdout.write('agent: fixed\\n');",
  ].join('\n'), 'utf8');
  return { repo, runnerCommand: `"${process.execPath}" "${fixer}"` };
}

function waitForStatus(supervisor, taskId, statuses, timeoutMs = 60_000) {
  const wanted = new Set(statuses);
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      supervisor.off('runner_status', onStatus);
      reject(new Error(`Timed out waiting for [${[...wanted]}] on ${taskId}`));
    }, timeoutMs);
    const onStatus = (record) => {
      if (record.taskId !== taskId || !wanted.has(record.status)) return;
      clearTimeout(timer);
      supervisor.off('runner_status', onStatus);
      resolve(record);
    };
    supervisor.on('runner_status', onStatus);
  });
}

async function runTask(repo, runnerCommand, taskId, autoMerge, verify = true) {
  const supervisor = new AgentSupervisor({ cwd: repo, killGraceMs: 200 });
  try {
    const finished = waitForStatus(supervisor, taskId, ['completed', 'failed']);
    await supervisor.dispatch({ taskId, runnerCommand, verify, autoMerge, timeoutSeconds: 60 });
    const record = await finished;
    return { record, log: supervisor.getLogs(taskId, 200).log };
  } finally {
    supervisor.shutdown();
  }
}

// An automatic run that merged its fix removes the fixed entry and says so in its log.
const merging = createProject('task-merge-shrink');
const merged = await runTask(merging.repo, merging.runnerCommand, 'task-merge-shrink', true);
assert.equal(merged.record.status, 'completed', `auto-merge failed: ${merged.record.error}`);
assert.deepEqual(loadBaseline(merging.repo), [], 'the fixed violation leaves the baseline');
assert.match(merged.log, /Rule baseline: 1 entry fixed and removed \(NATIV-ARCH-001\)/);
console.log('  ok an automatic run that merged its fix removes the entry and logs the rule');

// Without autoMerge the fix is not in the main checkout, so the baseline stays as it was.
const kept = createProject('task-keep-shrink');
const before = fs.readFileSync(baselinePath(kept.repo), 'utf8');
const notMerged = await runTask(kept.repo, kept.runnerCommand, 'task-keep-shrink', false);
assert.equal(notMerged.record.status, 'completed', `run failed: ${notMerged.record.error}`);
assert.equal(fs.readFileSync(baselinePath(kept.repo), 'utf8'), before);
assert.doesNotMatch(notMerged.log, /Rule baseline/);
console.log('  ok a run without autoMerge leaves the baseline unchanged');

// A baseline that cannot be written never fails a run that merged. Verification is off here,
// because the rules gate reads the same baseline and would fail the run first.
const broken = createProject('task-broken-shrink');
fs.writeFileSync(baselinePath(broken.repo), '{');
const survived = await runTask(broken.repo, broken.runnerCommand, 'task-broken-shrink', true, false);
assert.equal(survived.record.status, 'completed', `a baseline problem failed the run: ${survived.record.error}`);
assert.match(survived.log, /rule baseline not updated/);
console.log('  ok an unwritable baseline is logged and the merged run still completes');

console.log('Supervisor baseline shrink after an automatic merge passed');
