import './helpers/test-home.mjs';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';

console.log('--- Starting MCP Stdio Protocol & Tool Verification ---');

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const cliPath = path.join(repoRoot, 'bin', 'cli.js');
const SECRET = 'mcp-air-gap-secret';

const EXPECTED_TOOLS = [
  'nativ_task_next',
  'nativ_task_list',
  'nativ_task_show',
  'nativ_milestone_archive',
  'nativ_task_start',
  'nativ_task_complete',
  'nativ_task_block',
  'nativ_task_reclaim',
  'nativ_triage',
  'nativ_validate',
  'nativ_task_escalate',
  'nativ_learn_propose',
  'nativ_init',
  'nativ_status',
  'nativ_db_status',
  'nativ_db_diff',
  'nativ_db_inspect',
];

const EXPECTED_RESOURCES = [
  'nativ://context',
  'nativ://master-plan',
  'nativ://db-schema',
  'nativ://api-contracts',
  'nativ://escalation',
  'nativ://code-style',
];

/** A loopback port with nothing listening, so connections are refused quickly. */
async function closedPort() {
  const srv = net.createServer();
  await new Promise((resolve) => srv.listen(0, '127.0.0.1', resolve));
  const { port } = srv.address();
  await new Promise((resolve) => srv.close(resolve));
  return port;
}

function createFixtureProject() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nativ-mcp-'));
  const aiDir = path.join(dir, '.ai');
  fs.mkdirSync(aiDir, { recursive: true });
  fs.writeFileSync(path.join(aiDir, 'context.md'), '# Fixture Context\n', 'utf8');
  fs.writeFileSync(path.join(aiDir, 'db_schema.json'), JSON.stringify({ tables: [] }, null, 2), 'utf8');
  fs.writeFileSync(path.join(aiDir, 'api_contracts.json'), JSON.stringify({ endpoints: [] }, null, 2), 'utf8');
  const plan = {
    projectName: 'mcp-fixture',
    overallStatus: 'pending',
    activeMilestoneId: 'm1',
    lastUpdated: new Date().toISOString(),
    milestones: [
      {
        id: 'm1',
        name: 'Fixture Milestone',
        status: 'pending',
        tasks: [
          { id: 'task-1', title: 'First task', assignedSubagent: 'backend', dependencies: [], targetFiles: ['a.ts'], status: 'pending', verificationCommand: 'true', notes: '' },
          { id: 'task-2', title: 'Second task', assignedSubagent: 'qa-tester', dependencies: ['task-1'], targetFiles: ['b.ts'], status: 'pending', verificationCommand: 'true', notes: '' },
        ],
      },
    ],
  };
  fs.writeFileSync(path.join(aiDir, 'master_plan.json'), JSON.stringify(plan, null, 2), 'utf8');
  return dir;
}

/** Minimal newline-delimited JSON-RPC client over the server's stdio. */
function startServer(projectDir, env) {
  const child = spawn(process.execPath, [cliPath, 'mcp', projectDir], { cwd: projectDir, env, stdio: ['pipe', 'pipe', 'pipe'] });
  const pending = new Map();
  const rawStdoutLines = [];
  let stderr = '';
  let buffer = '';
  let nextId = 1;

  child.stderr.on('data', (chunk) => (stderr += chunk));
  child.stdout.on('data', (chunk) => {
    buffer += chunk;
    let idx;
    while ((idx = buffer.indexOf('\n')) !== -1) {
      const line = buffer.slice(0, idx).replace(/\r$/, '');
      buffer = buffer.slice(idx + 1);
      if (!line.trim()) continue;
      rawStdoutLines.push(line);
      let msg;
      try {
        msg = JSON.parse(line);
      } catch {
        continue; // Recorded in rawStdoutLines; asserted on later.
      }
      if (msg.id !== undefined && pending.has(msg.id)) {
        pending.get(msg.id)(msg);
        pending.delete(msg.id);
      }
    }
  });

  const send = (msg) => child.stdin.write(JSON.stringify(msg) + '\n');

  return {
    child,
    rawStdoutLines,
    stderr: () => stderr,
    notify: (method, params) => send({ jsonrpc: '2.0', method, ...(params ? { params } : {}) }),
    request(method, params) {
      const id = nextId++;
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          pending.delete(id);
          reject(new Error(`Timed out waiting for ${method}. stderr:\n${stderr}`));
        }, 15000);
        pending.set(id, (msg) => {
          clearTimeout(timer);
          resolve(msg);
        });
        send({ jsonrpc: '2.0', id, method, ...(params ? { params } : {}) });
      });
    },
    async callTool(name, args = {}) {
      const res = await this.request('tools/call', { name, arguments: args });
      return res;
    },
    // Windows locks the child's cwd until it exits, so callers await this before removing it.
    close() {
      const exited = new Promise((resolve) => {
        if (child.exitCode !== null || child.signalCode !== null) return resolve();
        child.once('exit', resolve);
      });
      child.stdin.end();
      child.kill();
      return exited;
    },
  };
}

function toolText(res) {
  assert.ok(res.result, `expected a result, got: ${JSON.stringify(res)}`);
  assert.equal(res.result.content[0].type, 'text');
  return res.result.content[0].text;
}

const projectDir = createFixtureProject();

// Strip host DB config so the child only sees the fixture connection below.
const env = { ...process.env };
for (const key of Object.keys(env)) {
  if (/^(PROD_)?DB_|^MYSQL_|^POSTGRES_|^PG(HOST|PORT|USER|PASSWORD|DATABASE)$|DATABASE_URL|MONGO|FIRESTORE/.test(key)) delete env[key];
}
// Triage stays offline: no provider keys, and NATIV_PROVIDER_CHILD switches the claude-cli provider off.
for (const key of ['GEMINI_API_KEY', 'GOOGLE_API_KEY', 'ANTHROPIC_API_KEY', 'NATIV_NOTIFY_WEBHOOK', 'NATIV_NOTIFY_COMMAND']) delete env[key];
env.NATIV_PROVIDER_CHILD = '1';
env.DEV_DATABASE_URL = `postgres://agent:${SECRET}@127.0.0.1:${await closedPort()}/fixture_dev`;

const server = startServer(projectDir, env);
let passed = 0;
const check = (label) => {
  passed++;
  console.log(`  ✔ ${label}`);
};

try {
  // 1. Initialization handshake
  const init = await server.request('initialize', {
    protocolVersion: '2025-06-18',
    capabilities: {},
    clientInfo: { name: 'nativ-test', version: '0.0.0' },
  });
  assert.equal(init.jsonrpc, '2.0');
  assert.equal(init.result.serverInfo.name, 'nativ', `unexpected serverInfo name ${init.result.serverInfo.name}`);
  assert.ok(init.result.capabilities.tools, 'server advertises tools capability');
  assert.ok(init.result.capabilities.resources, 'server advertises resources capability');
  server.notify('notifications/initialized');
  check('initialize handshake returns nativ serverInfo with tools + resources capabilities');

  // 2. Tool discovery
  const tools = await server.request('tools/list');
  const toolNames = tools.result.tools.map((t) => t.name);
  for (const name of EXPECTED_TOOLS) assert.ok(toolNames.includes(name), `missing tool ${name}`);
  assert.ok(toolNames.every((n) => n.startsWith('nativ_')), `every tool is namespaced nativ_: ${toolNames.filter((n) => !n.startsWith('nativ_')).join(', ')}`);
  assert.ok(!toolNames.some((n) => n.startsWith('agentj_')), 'the retired agentj_ aliases must not be exposed');
  assert.equal(new Set(toolNames).size, toolNames.length, 'no tool is registered twice');
  assert.ok(toolNames.includes('nativ_doctor'), 'the read-only doctor tool is exposed');
  assert.ok(!toolNames.some((n) => /sync|ui|studio|unlock|setup|fix|approve|reject/.test(n)), 'contract-writing, studio, unlock, approval and repair tools must not be exposed');
  const escalate = tools.result.tools.find((t) => t.name === 'nativ_task_escalate');
  assert.deepEqual([...escalate.inputSchema.required].sort(), ['details', 'taskId', 'type']);
  check(`tools/list exposes ${toolNames.length} nativ_* tools with input schemas and no legacy aliases`);

  // 3. Resource listing & reads
  const resources = await server.request('resources/list');
  const uris = resources.result.resources.map((r) => r.uri);
  for (const uri of EXPECTED_RESOURCES) assert.ok(uris.includes(uri), `missing resource ${uri}`);
  assert.ok(uris.every((u) => u.startsWith('nativ://')), `every resource is nativ://: ${uris.join(', ')}`);
  assert.ok(!uris.some((u) => u.startsWith('agentj://')), 'the retired agentj:// aliases must not be exposed');
  const legacyRead = await server.request('resources/read', { uri: 'agentj://master-plan' });
  assert.ok(legacyRead.error, 'reading a retired agentj:// URI is an error');
  check(`resources/list exposes ${uris.length} nativ:// resources and no legacy aliases`);

  const planRes = await server.request('resources/read', { uri: 'nativ://master-plan' });
  const planContent = planRes.result.contents[0];
  assert.equal(planContent.mimeType, 'application/json');
  assert.equal(JSON.parse(planContent.text).projectName, 'mcp-fixture');
  const ctxRes = await server.request('resources/read', { uri: 'nativ://context' });
  assert.match(ctxRes.result.contents[0].text, /Fixture Context/);
  const escRes = await server.request('resources/read', { uri: 'nativ://escalation' });
  assert.deepEqual(JSON.parse(escRes.result.contents[0].text), { escalations: [] });
  const styleRes = await server.request('resources/read', { uri: 'nativ://code-style' });
  const style = JSON.parse(styleRes.result.contents[0].text);
  assert.equal(style.missing, true);
  assert.match(style.hint, /nativ style scan/);
  check('resources/read returns .ai/ file contents (escalation defaults to empty)');

  // 4. nativ_task_next
  const next = await server.callTool('nativ_task_next');
  assert.notEqual(next.result.isError, true);
  const nextJson = JSON.parse(toolText(next));
  assert.equal(nextJson.status, 'ready');
  assert.equal(nextJson.task.id, 'task-1');
  assert.equal(nextJson.task.roleGuide, '.ai/subagents/backend.md');
  check('nativ_task_next returns the ready task as JSON with its role guide');

  // 5. Lifecycle mutation round-trip
  const start = await server.callTool('nativ_task_start', { taskId: 'task-1' });
  assert.notEqual(start.result.isError, true);
  assert.match(toolText(start), /in_progress/);
  assert.doesNotMatch(toolText(start), /\x1b\[/, 'ANSI color codes must be stripped');
  for (const skipVerify of [true, false]) {
    const bypass = await server.callTool('nativ_task_complete', { taskId: 'task-1', skipVerify });
    assert.equal(bypass.result.isError, true, 'skipVerify must be refused over MCP');
    assert.match(toolText(bypass), /skipVerify is not allowed over MCP/);
  }
  const stillOpen = JSON.parse(fs.readFileSync(path.join(projectDir, '.ai', 'master_plan.json'), 'utf8'));
  assert.equal(stillOpen.milestones[0].tasks[0].status, 'in_progress', 'a refused call must not complete the task');
  check('nativ_task_complete refuses skipVerify and leaves the task open');
  const complete = await server.callTool('nativ_task_complete', { taskId: 'task-1', notes: 'done via MCP' });
  assert.notEqual(complete.result.isError, true);
  const onDisk = JSON.parse(fs.readFileSync(path.join(projectDir, '.ai', 'master_plan.json'), 'utf8'));
  assert.equal(onDisk.milestones[0].tasks[0].status, 'completed');
  assert.equal(onDisk.milestones[0].tasks[0].notes, 'done via MCP');
  const next2 = JSON.parse(toolText(await server.callTool('nativ_task_next')));
  assert.equal(next2.task.id, 'task-2');
  check('nativ_task_start / nativ_task_complete update master_plan.json and advance task_next');

  // 5b. Lesson proposals go in as proposed; the schema rejects unknown roles
  const proposed = await server.callTool('nativ_learn_propose', {
    insight: 'Set the locale first', role: 'frontend', files: ['src/a.ts', 'src/b/'], taskId: 'task-1',
  });
  assert.notEqual(proposed.result.isError, true, toolText(proposed));
  const stored = JSON.parse(fs.readFileSync(path.join(projectDir, '.ai', 'learnings.json'), 'utf8')).learnings;
  assert.equal(stored.length, 1);
  assert.equal(stored[0].status, 'proposed');
  assert.deepEqual(stored[0].files, ['src/a.ts', 'src/b/']);
  const badRole = await server.callTool('nativ_learn_propose', { insight: 'x', role: 'frontnd' });
  assert.equal(badRole.result?.isError ?? Boolean(badRole.error), true, 'an unknown role is rejected');
  check('nativ_learn_propose stores a proposed lesson and rejects unknown roles');

  // 6. Error reporting
  const missing = await server.callTool('nativ_task_start', { taskId: 'task-404' });
  assert.equal(missing.result.isError, true);
  assert.match(toolText(missing), /not found/);
  const badArgs = await server.callTool('nativ_task_block', { taskId: 'task-2' });
  assert.ok(badArgs.error || badArgs.result?.isError, 'missing required "reason" must be rejected');
  check('unknown task IDs and invalid arguments are reported as tool errors');

  // 7. nativ_db_status (air-gap)
  const dbStatus = await server.callTool('nativ_db_status');
  assert.notEqual(dbStatus.result.isError, true, 'an offline database is a status report, not a tool failure');
  const dbText = toolText(dbStatus);
  const dbJson = JSON.parse(dbText);
  assert.equal(dbJson.dev.connected, false);
  assert.equal(dbJson.prod.connected, false);
  assert.ok(!dbText.includes(SECRET), 'db status output must never contain the raw password');
  assert.ok(!server.stderr().includes(SECRET), 'server stderr must never contain the raw password');
  check('nativ_db_status reports offline databases as JSON with masked credentials');

  // 7b. nativ_triage self-heals over MCP and returns the human card when a person must decide
  fs.writeFileSync(path.join(projectDir, '.ai', 'escalation.json'), JSON.stringify({ version: '1.0.0', escalations: [
    { id: 'esc-01', taskId: 'task-2', status: 'pending_review', summary: 'Destructive migration: DROP COLUMN requested', details: 'DROP COLUMN notes deletes user records.' },
  ] }));
  const triage = await server.callTool('nativ_triage', {});
  assert.notEqual(triage.result.isError, true, toolText(triage));
  const triageJson = JSON.parse(toolText(triage));
  assert.equal(triageJson.evaluations[0].evaluation.classification, 'REQUIRE_HUMAN_DECISION');
  assert.ok(triageJson.evaluations[0].evaluation.humanCard.options.length >= 2, 'the decision card reaches the agent');
  const unknownEsc = await server.callTool('nativ_triage', { escalationId: 'esc-99' });
  assert.equal(unknownEsc.result.isError, true);
  check('nativ_triage evaluates escalations over MCP and returns the decision card');

  // 7c. nativ_validate reports only problems and the verdict
  const incomplete = await server.callTool('nativ_validate', {});
  assert.equal(incomplete.result.isError, true);
  assert.match(toolText(incomplete), /✖ Missing: \.ai\/ui_specs\.md/);
  assert.equal(toolText(incomplete).match(/failed/gi).length, 1, 'the verdict is stated once');
  fs.writeFileSync(path.join(projectDir, '.ai', 'ui_specs.md'), '# UI\n');
  fs.mkdirSync(path.join(projectDir, '.ai', 'subagents'), { recursive: true });
  for (const guide of ['database', 'backend', 'frontend', 'qa-tester', 'architect', 'documenter']) fs.writeFileSync(path.join(projectDir, '.ai', 'subagents', `${guide}.md`), `# ${guide}\n`);
  const valid = await server.callTool('nativ_validate', {});
  assert.notEqual(valid.result.isError, true, toolText(valid));
  assert.match(toolText(valid), /All contracts are valid\.$/);
  assert.ok(!/✔/.test(toolText(valid)), 'passing checks are left out to keep the reply short');
  const apiPath = path.join(projectDir, '.ai', 'api_contracts.json');
  const apiBefore = fs.readFileSync(apiPath, 'utf8');
  fs.writeFileSync(apiPath, '{ broken');
  const invalid = await server.callTool('nativ_validate', {});
  fs.writeFileSync(apiPath, apiBefore);
  assert.equal(invalid.result.isError, true);
  assert.match(toolText(invalid), /✖ Malformed JSON in \.ai\/api_contracts\.json[\s\S]*Validation failed\./);
  check('nativ_validate returns only problems and a verdict');

  // 7d. nativ_decide without the decide fields is refused and the grant stays unused
  const { createMcpServer } = await import('../dist/mcp/server.js');
  const { mintGrant, consumeGrant } = await import('../dist/core/grants.js');
  const { proposeLearning, loadLearnings } = await import('../dist/core/learnings.js');
  const { resolveState, statePath } = await import('../dist/modules/state/index.js');
  const grantKey = () => 'test-key';
  const grantDir = statePath(resolveState(projectDir), 'grants');
  const lesson = proposeLearning(projectDir, { insight: 'decide over mcp' });
  const grantArgs = `lesson ${lesson.id} approve`;
  mintGrant({ dir: grantDir, verb: 'decide', args: grantArgs, caller: 'pm', sessionId: 's', keyProvider: grantKey });
  const inProcess = createMcpServer(projectDir, grantKey);
  const refused = await inProcess._registeredTools.nativ_decide.handler(
    { kind: 'lesson', id: lesson.id, decision: 'approve' }, {},
  );
  assert.equal(refused.isError, true, 'missing fields are refused over MCP');
  assert.equal(
    refused.content[0].text,
    '✖ decide needs --source (all of: --source --risk --reason).',
    'the lesson refusal names the first missing field',
  );
  assert.equal(loadLearnings(projectDir).learnings.find((l) => l.id === lesson.id).status, 'proposed');
  const left = consumeGrant({ dir: grantDir, verb: 'decide', args: grantArgs, keyProvider: grantKey });
  assert.equal(left.ok, true, 'the refused call left the grant unused');
  check('nativ_decide refuses missing fields over MCP and leaves the grant unused');

  // 8. stdout carries JSON-RPC frames only
  for (const line of server.rawStdoutLines) {
    const msg = JSON.parse(line);
    assert.equal(msg.jsonrpc, '2.0', `non JSON-RPC line on stdout: ${line}`);
  }
  assert.ok(!server.rawStdoutLines.some((l) => l.includes(SECRET)));
  check(`stdout contained only JSON-RPC frames (${server.rawStdoutLines.length} lines)`);

  console.log(`\n✔ All ${passed} MCP server checks passed.`);
} catch (err) {
  console.error('\n✖ MCP server verification failed:', err);
  console.error('--- server stderr ---\n' + server.stderr());
  process.exitCode = 1;
} finally {
  await server.close();
  fs.rmSync(projectDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
