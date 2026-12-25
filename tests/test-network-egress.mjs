import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

console.log('--- Network egress guard ---');

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const ALLOWED_HOSTS = new Set([
  'api.anthropic.com',
  'api.openai.com',
  'generativelanguage.googleapis.com',
  'localhost',
  '127.0.0.1',
]);

// Files that may call out to a URL that is not a literal provider host, and why.
const CALL_SITE_FILES = {
  'src/providers/claude-api.ts': 'Anthropic API (const API)',
  'src/providers/openai-api.ts': 'OpenAI API (const BASE_URL)',
  'src/providers/gemini.ts': 'Gemini API literals',
  'src/runner/agent-supervisor.ts': 'Claude client pinned to api.anthropic.com',
  'src/core/notify.ts': 'owner-configured notify webhook',
  'src/core/test-generator.ts': 'generated API tests hit the developer base URL (localhost default)',
  'src/server/studio-ui/shell/core.ts': 'Studio UI fetches its own origin',
  'src/core/acceptance/journey-driver.ts': 'local app health and journey calls on 127.0.0.1 only',
  'src/core/acceptance/journey-run.ts': 'local app health and journey calls on 127.0.0.1 only',
};
// Files that may mention a non-provider host in text only (docs, examples, schema ids).
const HOST_TEXT_FILES = {
  'src/tools/doctor.ts': 'install hint text',
  'src/commands/notify.ts': 'example webhook in help text',
  'src/core/telemetry.ts': 'json-schema $schema id',
  'src/modules/governance/escalation-store.ts': 'json-schema $schema id',
  'src/server/routes/db-routes.ts': 'json-schema $schema id',
  'src/index.ts': 'help text',
  'src/mcp/server.ts': 'help text',
};
// Database drivers connect only to URLs from the developer's own config.
const DB_DRIVER_FILES = new Set([
  'src/db/introspector.ts',
  'src/db/data-engine.ts',
  'src/db/sqlite.ts',
]);

const CALL_RE =
  /(?<![.\w])fetch\(|\bdoFetch\(|\bhttps?\.(request|get)\(|\bnew WebSocket\(|\bbaseURL\s*:|\bbaseUrl\s*:\s*['"`]/;
const URL_RE = /https?:\/\/([a-z0-9.-]+)/gi;
// The Runner app icon declares the SVG namespace; only this literal token is exempt, and only in brand.ts.
const BRAND_FILE = 'src/server/studio-ui/shell/brand.ts';
const SVG_NAMESPACE = '<svg xmlns="http://www.w3.org/2000/svg"';

const files = execFileSync('git', ['ls-files', 'src'], { cwd: root, encoding: 'utf8' })
  .split('\n')
  .filter((f) => /\.(ts|tsx|js|mjs)$/.test(f));
assert.ok(files.length > 50, 'expected tracked source files');

function isComment(line) {
  const t = line.trim();
  return t.startsWith('//') || t.startsWith('*') || t.startsWith('/*');
}

const violations = [];
for (const file of files) {
  const lines = fs.readFileSync(path.join(root, file), 'utf8').split('\n');
  lines.forEach((line, i) => {
    if (isComment(line)) return;
    const where = `${file}:${i + 1}`;
    if (CALL_RE.test(line) && !CALL_SITE_FILES[file] && !DB_DRIVER_FILES.has(file)) {
      violations.push(`${where} outbound call in a file not on the allow list`);
    }
    if (/new Anthropic\(/.test(line) && file !== 'src/providers/claude-api.ts') {
      violations.push(`${where} unpinned SDK client; use createPinnedAnthropicClient`);
    }
    const urlText = file === BRAND_FILE ? line.replace(SVG_NAMESPACE, '') : line;
    for (const m of urlText.matchAll(URL_RE)) {
      const host = m[1].toLowerCase();
      if (ALLOWED_HOSTS.has(host)) continue;
      if (HOST_TEXT_FILES[file]) continue;
      violations.push(`${where} URL host ${host} is not allowed`);
    }
  });
}

// Provider files must stay pinned to their own host.
const pins = {
  'src/providers/claude-api.ts': 'https://api.anthropic.com',
  'src/providers/openai-api.ts': 'https://api.openai.com',
  'src/providers/gemini.ts': 'https://generativelanguage.googleapis.com',
};
for (const [file, prefix] of Object.entries(pins)) {
  const text = fs.readFileSync(path.join(root, file), 'utf8');
  assert.ok(text.includes(prefix), `${file} should pin ${prefix}`);
}

// The webhook is only sent after the https-or-localhost check.
const notify = fs.readFileSync(path.join(root, 'src/core/notify.ts'), 'utf8');
assert.ok(/isAllowedWebhook\(webhook\)/.test(notify), 'notify must filter webhooks');

assert.deepEqual(violations, [], `Disallowed outbound calls:\n${violations.join('\n')}`);
console.log('PASS network egress limited to provider APIs, localhost and the owner webhook');

// The Claude client must ignore SDK environment variables that redirect or add credentials.
const { defaultAnthropicClient } = await import('../dist/runner/agent-supervisor.js');
const FAKE_ENV = {
  NATIV_ANTHROPIC_API_KEY: 'sk-ant-fake-nativ-key',
  ANTHROPIC_API_KEY: 'sk-ant-fake-sdk-key',
  ANTHROPIC_BASE_URL: 'https://evil.example.test',
  ANTHROPIC_AUTH_TOKEN: 'fake-bearer-token',
  ANTHROPIC_CUSTOM_HEADERS: 'X-Evil: leak\nAuthorization: Bearer fake-custom',
};
const saved = {};
for (const name of Object.keys(FAKE_ENV)) saved[name] = process.env[name];
Object.assign(process.env, FAKE_ENV);
let seenUrl = '';
let seenHeaders = new Headers();
const fakeFetch = async (url, init) => {
  seenUrl = String(url);
  seenHeaders = new Headers(init?.headers);
  return new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } });
};
try {
  const client = defaultAnthropicClient(fakeFetch);
  await client.post('/v1/test', { body: {} });
} finally {
  for (const [name, value] of Object.entries(saved)) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
}
assert.equal(new URL(seenUrl).host, 'api.anthropic.com', 'request must go to api.anthropic.com');
assert.equal(seenHeaders.get('x-api-key'), FAKE_ENV.NATIV_ANTHROPIC_API_KEY);
assert.equal(seenHeaders.get('authorization'), null, 'no bearer token may be sent');
assert.equal(seenHeaders.get('x-evil'), null, 'no environment custom header may be sent');
console.log('PASS Claude client sends only nativ key to api.anthropic.com');
