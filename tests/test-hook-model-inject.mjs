import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { runHookCheck } from '../dist/commands/hook.js';
import { agentModelAlias } from '../dist/core/hooks/delegation-guard.js';
import { parseVersion, roleEffortOutcome } from '../dist/core/hooks/delegation-guard.js';

// Claude model ids map to the family alias the Agent tool takes; other vendors' models do not.
assert.equal(agentModelAlias('claude-sonnet-5-5'), 'sonnet');
assert.equal(agentModelAlias('sonnet'), 'sonnet');
assert.equal(agentModelAlias('claude-3-5-haiku-20241022'), 'haiku');
assert.equal(agentModelAlias('us.anthropic.claude-opus-5-5-v1:0'), 'opus');
assert.equal(agentModelAlias('gpt-5.5'), null);
assert.equal(agentModelAlias(null), null);

// The effort field arrived in Claude Code 2.1.292; an unknown version is not trusted.
assert.deepEqual(parseVersion('2.1.292 (Claude Code)'), [2, 1, 292]);
assert.equal(parseVersion('no version here'), null);
assert.equal(roleEffortOutcome('high', () => '2.1.292 (Claude Code)').effort, 'high');
assert.equal(roleEffortOutcome('high', () => '2.1.291 (Claude Code)').effort, null);
assert.equal(roleEffortOutcome('high', () => null).effort, null);
assert.equal(roleEffortOutcome(null, () => { throw new Error('not read'); }).skipped, null);

const CURRENT = '2.1.300 (Claude Code)';
const proj = fs.mkdtempSync(path.join(os.tmpdir(), 'model-inject-'));
fs.mkdirSync(path.join(proj, '.nativ'));
fs.mkdirSync(path.join(proj, '.ai'));
const task = (id, extra = {}) => ({
  id, title: id, description: '', assignedSubagent: 'backend', dependencies: [],
  targetFiles: [], status: 'pending', verificationCommand: 'true', ...extra,
});
const plan = { milestones: [{ id: 'm1', title: 'm', tasks: [
  task('task-1'),
  task('task-2', { assignedSubagent: 'documenter' }),
] }] };
fs.writeFileSync(path.join(proj, '.ai', 'master_plan.json'), JSON.stringify(plan));
fs.writeFileSync(path.join(proj, '.nativ', 'config.json'), JSON.stringify({
  enforcement: 'warn',
  roles: {
    worker: { provider: 'claude-cli', model: 'claude-sonnet-5-5', effort: 'high' },
    architect: { provider: 'claude-cli', model: 'opus', effort: 'max' },
    explorer: { provider: 'claude-cli', effort: 'low' },
    verifier: { provider: 'codex-cli', model: 'gpt-5.5', effort: 'low' },
  },
}));

let versionReads = 0;

async function spawn(input, { cli = 'claude', mode, version = CURRENT } = {}) {
  let out = '';
  const payload = {
    hook_event_name: 'PreToolUse', tool_name: 'Agent', tool_input: input, cwd: proj, session_id: 's',
  };
  const stream = Readable.from([JSON.stringify(payload)]);
  const claudeVersion = () => {
    versionReads += 1;
    return version;
  };
  await runHookCheck(proj, {
    input: stream, output: (t) => (out += t), cli, mode, env: {}, claudeVersion,
  });
  return out ? JSON.parse(out) : null;
}
const decision = (r) => r?.hookSpecificOutput?.permissionDecision;
const updated = (r) => r?.hookSpecificOutput?.updatedInput;
const reason = (r) => r?.hookSpecificOutput?.permissionDecisionReason;

try {
  // A worker brief without a model gets the worker's model and effort; every other field is kept.
  const brief = {
    subagent_type: 'nativ:worker', description: 'impl', prompt: 'Implement task-1.', run_in_background: false,
  };
  let r = await spawn(brief);
  assert.equal(decision(r), 'allow');
  assert.deepEqual(updated(r), { ...brief, model: 'sonnet', effort: 'high' });
  assert.match(reason(r), /on sonnet with high effort, the model and effort set for its role/);

  // A named model no longer stops the effort: only the effort is added.
  r = await spawn({ ...brief, model: 'sonnet' });
  assert.deepEqual(updated(r), { ...brief, model: 'sonnet', effort: 'high' });
  assert.match(reason(r), /with high effort, the effort set for its role/);

  // A named effort is kept, with or without a model.
  r = await spawn({ ...brief, effort: 'low' });
  assert.deepEqual(updated(r), { ...brief, model: 'sonnet', effort: 'low' });
  assert.equal(await spawn({ ...brief, model: 'sonnet', effort: 'low' }), null);

  // A named model that is not the role's is still refused, naming the alias.
  r = await spawn({ ...brief, model: 'opus' });
  assert.equal(decision(r), 'deny');
  assert.match(reason(r), /Use model "sonnet" for task-1/);

  // An id role gets its own role's model and effort.
  r = await spawn({ subagent_type: 'architect', prompt: 'esc-1' });
  assert.deepEqual(updated(r), { subagent_type: 'architect', prompt: 'esc-1', model: 'opus', effort: 'max' });

  // Before 2.1.292 the effort is left out and the reason says so; the model still applies.
  const old = await spawn(brief, { version: '2.1.200 (Claude Code)' });
  assert.deepEqual(updated(old), { ...brief, model: 'sonnet' });
  assert.match(reason(old), /not applied: Claude Code 2\.1\.200 is older than 2\.1\.292/);

  // An unknown version leaves the effort out too.
  const unknown = await spawn(brief, { version: null });
  assert.deepEqual(updated(unknown), { ...brief, model: 'sonnet' });
  assert.match(reason(unknown), /not applied: the Claude Code version is unknown/);

  // A role with an effort but no model: nothing is rewritten, so a context message says why.
  const explorer = { subagent_type: 'explorer', prompt: 'm1' };
  const context = await spawn(explorer, { version: '2.1.200 (Claude Code)' });
  assert.match(context.hookSpecificOutput.additionalContext, /effort set for the role was not applied/);
  r = await spawn(explorer);
  assert.deepEqual(updated(r), { ...explorer, effort: 'low' });

  // Left alone: a role with no effort or model, a non-Claude provider, a free-text helper, another CLI,
  // enforcement off. None of them reads the Claude Code version.
  versionReads = 0;
  assert.equal(await spawn({ subagent_type: 'documenter', prompt: 'Implement task-2.' }), null);
  assert.equal(await spawn({ subagent_type: 'verifier', prompt: 'm1' }), null);
  assert.equal(await spawn({ subagent_type: 'Explore', prompt: 'Find the login code' }), null);
  assert.equal(await spawn(brief, { cli: 'codex' }), null);
  assert.equal(await spawn(brief, { mode: 'off' }), null);
  assert.equal(versionReads, 0);

  // The activity log records the model the agent will really run on.
  const logs = fs.readdirSync(proj, { recursive: true }).filter((f) => /events-.*\.jsonl$/.test(String(f)));
  const events = logs.flatMap((f) => fs.readFileSync(path.join(proj, String(f)), 'utf8').split('\n').filter(Boolean));
  const spawns = events.map((line) => JSON.parse(line)).filter((e) => e.data?.spawn);
  assert.ok(spawns.some((e) => e.data.spawn.model === 'sonnet'), 'the injected model is logged');
} finally {
  fs.rmSync(proj, { recursive: true, force: true });
}

console.log('hook model inject: ok');
