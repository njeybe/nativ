// Snapshot of nativ's own public surface (CLI, MCP tools, formats) against data/surface.json.
// Update path after an intended change: node tests/test-public-surface.mjs --update
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { z } from 'zod';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const load = (rel) => import(pathToFileURL(path.join(root, 'dist', rel)).href);
const snapshotFile = path.join(root, 'data', 'surface.json');

function commandEntry(cmd, prefix) {
  const name = `${prefix}${cmd.name()}`.trim();
  const own = {
    name,
    aliases: cmd.aliases(),
    arguments: cmd.registeredArguments.map((a) => `${a.name()}${a.required ? '' : '?'}`),
    options: cmd.options.map((o) => o.flags).sort(),
  };
  return [own, ...cmd.commands.flatMap((c) => commandEntry(c, `${name} `))];
}

function toolEntry(name, tool) {
  const shape = tool.inputSchema?.shape ?? {};
  const fields = Object.keys(shape).sort().map((key) => [key, z.toJSONSchema(shape[key])]);
  return { name, input: Object.fromEntries(fields) };
}

function layoutOf(names) {
  const sorted = Object.entries(names).sort(([a], [b]) => a.localeCompare(b));
  return Object.fromEntries(sorted.map(([key, v]) => [key, `${v.root}:${v.rel}`]));
}

const readSource = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

// Studio API: routes come from the server's source text, events and cookie from its modules.
function studioRoutes() {
  const server = readSource('src/server/studio-server.ts');
  const cases = [...server.matchAll(/case '([A-Z]+ \/[^']*)':/g)].map((m) => m[1]);
  const fontPrefix = readSource('src/server/routes/font-routes.ts').match(/FONT_PREFIX = '([^']+)'/);
  assert.ok(fontPrefix, 'FONT_PREFIX not found in font-routes.ts');
  assert.ok(server.includes('isFontPath(url.pathname)'), 'font route is no longer dispatched');
  return [...new Set([...cases, `GET ${fontPrefix[1]}<file>`])].sort();
}

async function studioSurface() {
  const hub = await load('server/event-hub.js');
  const session = await load('server/studio-session.js');
  const heartbeats = [...readSource('src/server/event-hub.ts').matchAll(/broadcast\('([a-z_]+)'/g)];
  const events = [...hub.PIPELINE_EVENT_NAMES, ...hub.RUNNER_EVENT_NAMES, ...heartbeats.map((m) => m[1])];
  return {
    routes: studioRoutes(),
    events: [...new Set(events)].sort(),
    cookie: session.STUDIO_KEY_COOKIE,
  };
}

async function buildSurface() {
  const { createProgram } = await load('index.js');
  const { createMcpServer } = await load('mcp/server.js');
  const { STATE_NAMES } = await load('modules/state/index.js');
  const tools = createMcpServer(root)._registeredTools;
  const cli = createProgram().commands.flatMap((c) => commandEntry(c, ''));
  return {
    cli: cli.sort((a, b) => a.name.localeCompare(b.name)),
    mcpTools: Object.keys(tools).sort().map((n) => toolEntry(n, tools[n])),
    planFormat: STATE_NAMES.plan.rel,
    stateLayout: layoutOf(STATE_NAMES),
    studio: await studioSurface(),
  };
}

const lines = (value) => JSON.stringify(value, null, 2).split('\n');

function diffText(want, got) {
  const a = new Set(want);
  const b = new Set(got);
  const out = [];
  for (const l of want) if (!b.has(l)) out.push(`- ${l}`);
  for (const l of got) if (!a.has(l)) out.push(`+ ${l}`);
  return out.slice(0, 40).join('\n');
}

const surface = await buildSurface();
if (process.argv.includes('--update')) {
  fs.writeFileSync(snapshotFile, `${JSON.stringify(surface, null, 2)}\n`);
  console.log('data/surface.json updated');
} else {
  const saved = JSON.parse(fs.readFileSync(snapshotFile, 'utf8'));
  const diff = diffText(lines(saved), lines(surface));
  assert.ok(
    diff === '',
    `The public surface changed:\n${diff}\n\nIf intended, run: node tests/test-public-surface.mjs --update `
      + 'and mark the task breaking or feature (plan edit --change <kind>).',
  );
  console.log('public surface matches data/surface.json');
}

// release.breakingCheck is optional and must be a command string.
const { parseSettings } = await load('core/settings/schema.js');
assert.equal(parseSettings({}).release.breakingCheck, null);
assert.equal(parseSettings({ release: { breakingCheck: 'npm test' } }).release.breakingCheck, 'npm test');
assert.throws(() => parseSettings({ release: { breakingCheck: 3 } }), /release.breakingCheck/);
