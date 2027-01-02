import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { runHookCheck } from '../dist/commands/hook.js';
import { staticGuard, rawDenyReason } from '../dist/core/hooks/static-guard.js';

for (const k of ['GEMINI_API_KEY', 'GOOGLE_API_KEY', 'ANTHROPIC_API_KEY', 'OPENAI_API_KEY',
  'NATIV_ANTHROPIC_API_KEY', 'NATIV_OPENAI_API_KEY', 'NATIV_GEMINI_API_KEY']) delete process.env[k];
process.env.NATIV_PROVIDER_CHILD = '1';
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'sg-home-'));
process.env.NATIV_HOME = home;
const proj = fs.mkdtempSync(path.join(os.tmpdir(), 'sg-'));

const bash = (command) => ({ tool_name: 'Bash', tool_input: { command }, cwd: proj });

async function hook(payload, options = {}) {
  let out = '';
  const input = Readable.from([payload]);
  await runHookCheck(proj, { input, output: (t) => (out += t), mode: 'warn', ...options });
  return out ? JSON.parse(out) : null;
}
const decision = (o) => o?.hookSpecificOutput?.permissionDecision ?? 'none';

// Deny: every human-only verb, plain or compound, any invocation style.
for (const command of ['nativ check rules', 'nativ task add --accept "works"']) {
  assert.notEqual(staticGuard(bash(command))?.kind, 'deny');
  assert.equal(rawDenyReason(command), null);
}
const accepts = [
  'nativ check rules --accept .', 'nativ check rules . --accept', 'echo hi && nativ check rules --accept',
];
for (const command of accepts) assert.ok(rawDenyReason(command));
const denied = [
  ...accepts,
  'nativ task unlock task-1', 'nativ learn approve 3', 'nativ learn reject 3', 'nativ plan approve',
  'nativ plan reject', 'nativ style decide x', 'nativ digest undo', 'nativ digest seen', 'nativ db sync --yes',
  'nativ task complete t1 --no-verify', 'nativ forget', 'nativ migrate --remove-old', 'nativ plan agree',
  'nativ release publish', 'nativ eval rate 1', 'echo hi && nativ task unlock t',
  'nativ models --disconnect claude-api', 'nativ models --json --disconnect=openai-api',
  'node /p/bin/nativ.mjs db sync', 'git config nativ.projectId x', 'sh -c "nativ forget"',
  'nativ profile prototype', 'nativ profile solo', 'nativ profile enterprise', 'nativ profile PROTOTYPE',
  'nativ profile --json solo', 'nativ profile enterprise --json', 'NATIV_ROLE=pm nativ profile solo',
  'NATIV_HEADLESS_OVERRIDE=1 nativ profile prototype', 'node C:\\tools\\nativ.mjs profile solo',
  'nativ status && nativ profile solo', 'nativ setup --enforcement=warn', 'nativ setup --enforcement warn',
];
for (const command of denied) {
  assert.equal(staticGuard(bash(command))?.kind, 'deny', command);
  assert.equal(decision(await hook(JSON.stringify(bash(command)))), 'deny', command);
  assert.equal(decision(await hook(JSON.stringify(bash(command)), { mode: 'off' })), 'deny', `${command} (off)`);
}

// Owner-only commands run as the package entry file cli.js, or under a name with a version tag.
const sideDoors = [
  'NATIV_HEADLESS_OVERRIDE=1 node node_modules/@njeybe/nativ/bin/cli.js profile prototype',
  'node bin/cli.js settings set testIntegrity off', 'node bin/cli.js setup --enforcement warn',
  'node bin/cli.js plan agree', 'node ./bin/CLI.JS profile solo',
  'node bin\\Cli.Js profile enterprise',
  'node C:\\Users\\me\\node_modules\\@njeybe\\nativ\\bin\\cli.js profile prototype',
  'npx @njeybe/nativ@3.11.0 profile prototype', 'npx nativ@latest profile solo',
  'npx -y @njeybe/nativ@3.11.0 profile enterprise --json',
  'pnpm dlx @njeybe/nativ@3.11.0 profile solo',
  'npx -p @njeybe/nativ@3.11.0 nativ profile prototype',
  'npx --package=nativ@3.11.0 nativ plan agree',
  'npx @njeybe/nativ@3.11.0 profile prototype nativ',
];
for (const command of sideDoors) {
  assert.equal(staticGuard(bash(command))?.kind, 'deny', command);
  assert.equal(decision(await hook(JSON.stringify(bash(command)))), 'deny', command);
}
assert.ok(rawDenyReason('{"command": "node bin/cli.js profile prototype"'));
assert.ok(rawDenyReason('{"command": "npx nativ@latest plan agree"'));
assert.equal(rawDenyReason('{"command": "node bin/cli.js build"'), null);
// The allow side stays narrow: a cli.js can belong to any program, so it never gets an allow.
const notOwnerOnly = [
  'node bin/cli.js check docs x.md', 'node bin/cli.js profile', 'node other/cli.js build',
  'npx nativ@latest task next',
];
for (const command of notOwnerOnly) {
  assert.notEqual(staticGuard(bash(command))?.kind, 'deny', command);
  assert.equal(staticGuard(bash(command)), null, `${command} gets no allow`);
  assert.notEqual(decision(await hook(JSON.stringify(bash(command)))), 'deny', command);
}

// An owner-only verb's deny reason names the help route that no deny rule matches.
assert.ok(staticGuard(bash('nativ plan agree')).reason.includes('nativ plan help agree'));
assert.ok(staticGuard(bash('nativ eval rate 1')).reason.includes('nativ eval help rate'));
assert.notEqual(staticGuard(bash('nativ plan help agree'))?.kind, 'deny');

// nativ profile has no help page; its deny reason points to nativ profile, which shows the profile.
for (const verb of ['prototype', 'solo', 'enterprise']) {
  const reason = staticGuard(bash(`nativ profile ${verb.toUpperCase()}`)).reason;
  assert.equal(reason, `nativ profile ${verb} is reserved for a person; an agent may not run it. `
    + 'To see the profile, run nativ profile.');
}

// A release tag push publishes to npm; only nativ release publish may do that.
const tagPushes = [
  'git push origin v3.8.2', 'git push --tags', 'git push --follow-tags origin main',
  'git push origin refs/tags/v3.8.2', 'git push origin HEAD:refs/tags/x',
  'git tag v3.8.2 && git push origin v3.8.2', 'git -C . push origin v1.0.0',
];
for (const command of tagPushes) {
  const verdict = staticGuard(bash(command));
  assert.equal(verdict?.kind, 'deny', command);
  assert.match(verdict.reason, /nativ release publish/, command);
}
for (const command of ['git push origin dev', 'git push -u origin docs/x', 'git tag v3.8.2']) {
  assert.notEqual(staticGuard(bash(command))?.kind, 'deny', command);
}

// A help call stays help with a redirect; the same call without --help is still denied.
for (const command of [
  'nativ plan agree --help 2>&1', 'nativ plan agree -h >/dev/null', 'nativ plan agree --help 2>/dev/null',
  'nativ plan agree --help > out.txt', 'nativ release publish --help 2>&1',
]) {
  assert.notEqual(staticGuard(bash(command))?.kind, 'deny', command);
}
for (const command of ['nativ plan agree 2>&1', 'nativ plan agree > out.txt', 'nativ plan agree 2>/dev/null']) {
  assert.equal(staticGuard(bash(command))?.kind, 'deny', command);
}

// Quoted text that only names a command is data, not an invocation.
const notDenied = [
  'nativ task add --title "t" --description "run nativ plan agree later"',
  'nativ task add --description="nativ plan agree; nativ forget"',
  'git commit -m "mention nativ style decide here"',
  'git commit -m \'nativ task unlock x\' --message "nativ forget"',
  'echo "nativ plan agree"',
  'echo \'nativ forget; nativ db sync\'',
  'nativ task block t --reason "do not nativ learn approve"',
  'nativ task add --title "t" --description "switch later with nativ profile solo"',
  'echo "nativ profile PROTOTYPE"', 'nativ task add --accept "nativ setup --enforcement=warn" | cat',
  'nativ task note t --notes "nativ eval rate" --details \'nativ forget\'',
  'nativ task add --accept "nativ settings set x" -d "nativ models set y" | cat',
  'nativ task add --accept="nativ settings set x" | cat',
  'git commit -F - <<EOF\nnativ plan agree\nnativ forget\nEOF',
  'cat <<\'EOF\'\nnativ task unlock t\nEOF',
];
for (const command of notDenied) {
  assert.notEqual(staticGuard(bash(command))?.kind, 'deny', command);
}

// Quoted text that is executed, or real invocations around quotes, still deny.
const stillDenied = [
  'bash -c "nativ forget"', "sh -c 'nativ plan agree'", 'eval "nativ task unlock t"',
  "eval 'nativ forget'", 'echo $(nativ forget)', 'echo `nativ forget`', 'echo x; nativ forget',
  'git commit -m "x" && nativ plan agree', 'echo x | nativ forget', 'echo "$(nativ forget)"',
  'git commit -m "$(nativ plan agree)"', 'echo "`nativ forget`"', 'nativ "forget"',
  'nativ plan "agree"', 'nativ "plan agree"', '"nativ" forget', 'env sh -c "nativ forget"',
  'nativ task add --description "x" && nativ forget', 'bash <<EOF\nnativ forget\nEOF',
  'git commit -m "x"; nativ db sync --yes', 'echo "a" ; sh -c "echo b; nativ forget"',
  'nativ task add --accept "$(nativ forget)" | cat', 'nativ task add -d "`nativ forget`"',
  'nativ task add --accept "x" | nativ forget',
  'bash -c "bash -c \\"nativ forget\\""', 'nativ task complete t --reason "x" --no-verify',
];
for (const command of stillDenied) {
  assert.equal(staticGuard(bash(command))?.kind, 'deny', command);
}

// Secret files: path strings only, nothing is read.
const secrets = ['.env', '.env.local', 'server.key', 'cert.pem', 'sub/dir/.env.production'];
const secretPayloads = [];
for (const f of secrets) {
  secretPayloads.push({ tool_name: 'Read', tool_input: { file_path: f } });
  secretPayloads.push({ tool_name: 'NotebookRead', tool_input: { notebook_path: f } });
  secretPayloads.push({ tool_name: 'Grep', tool_input: { pattern: 'x', path: f } });
  secretPayloads.push({ tool_name: 'Glob', tool_input: { pattern: f } });
  for (const verb of ['cat', 'type', 'head -n 5', 'tail', 'less', 'more', 'Get-Content', 'gc',
    'grep -n x', 'rg x', 'findstr x', 'sls x', 'cp', 'copy', 'Copy-Item']) {
    secretPayloads.push(bash(`${verb} ${f}`));
  }
  secretPayloads.push(bash(`cat < ${f}`), bash(`echo hi && cat "${f}"`), bash(`sh -c "cat ${f}"`));
}
for (const payload of secretPayloads) {
  const label = JSON.stringify(payload);
  assert.equal(staticGuard(payload)?.kind, 'deny', label);
  const withCwd = { ...payload, cwd: proj };
  for (const mode of ['warn', 'off']) {
    assert.equal(decision(await hook(JSON.stringify(withCwd), { mode })), 'deny', `${label} ${mode}`);
  }
}
const harmless = [
  { tool_name: 'Read', tool_input: { file_path: '.env.example' } },
  { tool_name: 'Read', tool_input: { file_path: 'src/index.ts' } },
  { tool_name: 'Glob', tool_input: { pattern: 'src/**/*.ts' } },
  bash('cat .env.example'), bash('cat README.md'), bash('git commit -m "update .env docs"'),
  bash('echo "see server.key and cert.pem"'), bash('grep -rn TODO src'),
  bash('nativ profile'), bash('nativ profile --help'), bash('nativ profile --json'), bash('nativ setup'),
];
for (const payload of harmless) {
  assert.notEqual(staticGuard(payload)?.kind, 'deny', JSON.stringify(payload));
}
assert.equal(staticGuard(bash('nativ unsetup'))?.kind, 'deny');
assert.equal(decision(await hook(JSON.stringify(bash('nativ unsetup')))), 'deny');

// Allow: one plain nativ call; compound calls and others get no allow.
assert.equal(staticGuard(bash('nativ status --json'))?.kind, 'allow');
assert.equal(staticGuard(bash('node /p/bin/nativ.mjs task next'))?.kind, 'allow');
assert.equal(staticGuard(bash('nativ status && ls')), null);
assert.equal(staticGuard(bash('nativ status | cat')), null);
assert.equal(staticGuard(bash('ls src')), null);
assert.equal(decision(await hook(JSON.stringify(bash('nativ status')))), 'none');

// Ask: never falls through to allow.
const askPayload = { tool_name: 'Edit', tool_input: { file_path: '/r/.git/config' }, cwd: proj };
assert.equal(staticGuard(askPayload)?.kind, 'ask');
assert.equal(decision(await hook(JSON.stringify(askPayload))), 'ask');

// Fail closed: a throwing static stage denies and exits 2.
process.exitCode = 0;
const thrown = await hook(JSON.stringify(bash('ls')), { staticStage: () => { throw new Error('boom'); } });
assert.equal(decision(thrown), 'deny');
assert.equal(process.exitCode, 2);
process.exitCode = 0;

// Fail closed: unparseable text that matches a deny pattern.
assert.ok(rawDenyReason('{"command": "nativ task unlock x"'));
assert.ok(rawDenyReason('{"command": "nativ profile PROTOTYPE"'));
assert.ok(rawDenyReason('{"command": "nativ setup --enforcement=warn"'));
assert.equal(rawDenyReason('{"command": "nativ profile"'), null);
assert.equal(rawDenyReason('{"command": "ls"'), null);
const rawOut = await hook('{"tool_input": {"command": "nativ db sync"');
assert.equal(decision(rawOut), 'deny');
assert.equal(process.exitCode, 2);
process.exitCode = 0;
assert.equal(await hook('not json at all'), null, 'unrelated garbage still fails open');
assert.equal(process.exitCode ?? 0, 0);

fs.rmSync(proj, { recursive: true, force: true });
fs.rmSync(home, { recursive: true, force: true });
console.log('static guard ok');
