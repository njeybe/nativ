// API and UI contract drift: route extraction, matching, the gate modes, and the three gates.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execSync } from 'node:child_process';
import {
  checkContractDrift, contractDriftGate, extractCodeRoutes, driftReportLines, loadContractDriftSettings,
} from '../dist/modules/guards/index.js';
import { verifyBatch } from '../dist/core/verifier.js';
import { checkMilestone, milestoneDrift } from '../dist/runner/milestone-check.js';
import { worktreeCreate } from '../dist/runner/worktree-actions.js';
import { runGate } from '../dist/app/task-gate.js';
import { worktreeMerge } from '../dist/runner/worktree-merge-action.js';

console.log('--- Starting Contract Drift Tests ---');
const temps = [];

function write(dir, rel, text) {
  fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
  fs.writeFileSync(path.join(dir, rel), text);
}

function project(files, { contract, ui, config, plan } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nativ-drift-'));
  temps.push(dir);
  fs.mkdirSync(path.join(dir, '.ai'), { recursive: true });
  for (const [rel, text] of Object.entries(files)) write(dir, rel, text);
  if (contract) write(dir, '.ai/api_contracts.json', JSON.stringify(contract));
  if (ui) write(dir, '.ai/ui_specs.md', ui);
  if (config) write(dir, '.nativ/config.json', JSON.stringify(config));
  if (plan) write(dir, '.ai/master_plan.json', JSON.stringify(plan));
  return dir;
}

const routesOf = (dir) => extractCodeRoutes(dir).map((r) => `${r.method} ${r.path}`).sort();

// ─── Extraction ───────────────────────────────────────────────────────────────
{
  const dir = project({
    'src/server.ts': [
      "import express from 'express';",
      "import users from './routes/users';",
      'const app = express();',
      "// app.get('/commented', (req, res) => {});",
      "/* app.post('/blocked', h); */",
      "app.use('/api', users);",
      "app.get('/health', (req, res) => res.send('ok'));",
      "app.get('port');",
      "app.route('/items').get(list).post(create);",
    ].join('\n'),
    'src/routes/users.ts': [
      "import { Router } from 'express';",
      'const router = Router();',
      "router.get('/users/:id', getUser);",
      "router.delete('/users/:id', auth, removeUser);",
      'export default router;',
    ].join('\n'),
    'src/web/client.ts': [
      "import axios from 'axios';",
      "const api = axios.create({ baseURL: '/api' });",
      "export const load = () => api.get('/users', { params: {} });",
      "export const save = (u) => api.post('/users', u);",
    ].join('\n'),
    'src/web/wrapped.ts': "import { api } from './api';\nexport const f = () => api.get('/orders', { x: 1 });\n",
    'src/routes/users.test.ts': "import request from 'supertest';\napp.get('/from-test', h);\n",
  });
  assert.deepEqual(routesOf(dir), [
    'DELETE /api/users/:id', 'GET /api/users/:id', 'GET /health', 'GET /items', 'POST /items',
  ]);
  console.log('✔ express: mounts across files, route chains, comments, clients and tests left out');
}

{
  const dir = project({
    'server.js': [
      "const fastify = require('fastify')();",
      "fastify.register(require('./plugins/orders'), { prefix: '/v2' });",
      "fastify.route({ method: ['GET', 'HEAD'], url: '/ping', handler: h });",
    ].join('\n'),
    'plugins/orders.js': [
      'module.exports = async function (fastify, opts) {',
      "  fastify.get('/orders', { schema: {} }, async () => []);",
      "  fastify.post('/orders', async () => ({}));",
      '};',
    ].join('\n'),
  });
  assert.deepEqual(routesOf(dir), ['GET /ping', 'GET /v2/orders', 'POST /v2/orders']);
  console.log('✔ fastify: route objects, plugins as parameters, register prefixes');
}

{
  const dir = project({
    'src/index.ts': [
      "import { Hono } from 'hono';",
      "import books from './books';",
      "const app = new Hono().basePath('/api');",
      "app.route('/books', books);",
      "app.get('/', (c) => c.text('hi'));",
    ].join('\n'),
    'src/books.ts': [
      "import { Hono } from 'hono';",
      'const books = new Hono();',
      "books.get('/:id', (c) => c.json({}));",
      'export default books;',
    ].join('\n'),
    'src/koa.ts': [
      "import Router from '@koa/router';",
      "const router = new Router({ prefix: '/tags' });",
      "router.get('/', list);",
      "router.del('/:id', remove);",
    ].join('\n'),
  });
  assert.deepEqual(routesOf(dir), ['DELETE /tags/:id', 'GET /api', 'GET /api/books/:id', 'GET /tags']);
  console.log('✔ hono basePath and route mounts, koa router prefix');
}

{
  const dir = project({
    'src/main.ts': "const app = await NestFactory.create(AppModule);\napp.setGlobalPrefix('api');\n",
    'src/cats.controller.ts': [
      "import { Controller, Get, Post } from '@nestjs/common';",
      "@Controller('cats')",
      'export class CatsController {',
      '  constructor(private readonly config: ConfigService) {}',
      "  @Get() findAll() { return this.config.get('/not-a-route', x); }",
      "  @Get(':id') findOne() {}",
      '  @Post() create() {}',
      '}',
    ].join('\n'),
    'app/(shop)/orders/[id]/route.ts': 'export async function GET() {}\nexport const DELETE = async () => {};\n',
    'app/_lib/route.ts': 'export function GET() {}\n',
    'pages/api/users/index.ts': "export default function h(req, res) { if (req.method === 'POST') {} }\n",
    'pages/api/ping.ts': 'export default function h(req, res) {}\n',
  });
  assert.deepEqual(routesOf(dir), [
    '* /api/ping', 'DELETE /orders/[id]', 'GET /api/cats', 'GET /api/cats/:id', 'GET /orders/[id]',
    'POST /api/cats', 'POST /api/users',
  ]);
  console.log('✔ nest controllers with a global prefix, next app router and pages/api');
}

{
  const dir = project({
    'src/app.ts': [
      "import express from 'express';",
      "import users from './users';",
      "import admin from './admin';",
      "import legacy from './legacy';",
      "const API = '/api';",
      'const VERSION = "v2";',
      'const app = express();',
      "app.use(`${API}/${VERSION}`, users);",
      'app.use(API + "/admin", admin);',
      'app.use(config.prefix, legacy);',
      "app.get(`${API}/status`, (req, res) => {});",
    ].join('\n'),
    'src/users.ts': "import { Router } from 'express';\nconst r = Router();\nr.get('/users', h);\nexport default r;\n",
    'src/admin.ts': "import { Router } from 'express';\nconst r = Router();\nr.post('/reset', h);\nexport default r;\n",
    'src/legacy.ts': "import { Router } from 'express';\nconst r = Router();\nr.get('/old', h);\nexport default r;\n",
  });
  const routes = extractCodeRoutes(dir);
  assert.deepEqual(routes.map((r) => `${r.method} ${r.path}`).sort(), [
    'GET /api/status', 'GET /api/v2/users', 'GET /old', 'POST /api/admin/reset',
  ]);
  assert.equal(routes.find((r) => r.path === '/old').mounted, false, 'an unresolved prefix is not treated as empty');
  assert.equal(routes.find((r) => r.path === '/api/v2/users').mounted, true);

  const withContract = project({
    'src/app.ts': "import express from 'express';\nimport legacy from './legacy';\nconst app = express();\n"
      + 'app.use(process.env.PREFIX, legacy);\n',
    'src/legacy.ts': "import { Router } from 'express';\nconst r = Router();\nr.get('/old', h);\nexport default r;\n",
  }, { contract: { endpoints: [{ method: 'GET', path: '/v1/old' }] } });
  assert.equal(checkContractDrift(withContract).issues.length, 0, 'an unknown prefix falls back to the path ending');
  console.log('✔ constant, template and joined prefixes resolve; unknown prefixes stay unknown');
}

// ─── Matching and report ──────────────────────────────────────────────────────
const UI = [
  '# UI', '## Component Map',
  '| Region | Component | File path | States | Section |',
  '| :--- | :--- | :--- | :--- | :--- |',
  '| main | `<UserList>` | `src/components/UserList.tsx` | | |',
  '| main | <Cart> | src/components/Cart.tsx | | |',
  '| side | <NavMenu> | src/components/Sidebar.tsx | | |',
  '| | | | | [appointment-list](#appointment-list) |',
  '## Copy', '| a | b |',
].join('\n');

function apiProject(extra = {}) {
  return project({
    'src/server.ts': [
      "import express from 'express';",
      'const app = express();',
      "app.get('/api/v1/users', list);",
      "app.get('/api/v1/users/:userId', one);",
      "app.delete('/api/v1/users/:id', remove);",
    ].join('\n'),
    'src/components/UserList.tsx': 'export function UserList() { return null; }\n',
    'src/components/Sidebar.tsx': 'export function Sidebar() { return null; }\n',
  }, {
    contract: {
      baseUrl: 'https://example.test/api/v1',
      endpoints: [
        { id: 'list', method: 'GET', path: '/users' },
        { id: 'one', method: 'get', path: '/users/{id}' },
        { id: 'ghost', method: 'POST', path: '/ghosts' },
      ],
    },
    ui: UI,
    ...extra,
  });
}

{
  const dir = apiProject();
  const r = checkContractDrift(dir);
  assert.deepEqual(r.api, { checked: true, codeRoutes: 3, contractRoutes: 3, matched: 2 });
  assert.deepEqual(r.ui, { checked: true, components: 3 });
  assert.deepEqual(r.issues.map((i) => `${i.kind} ${i.method ?? i.component}`), [
    'undocumented-route DELETE', 'missing-route POST', 'ui-missing-file Cart', 'ui-missing-component NavMenu',
  ]);
  assert.match(r.issues[0].message, /DELETE \/api\/v1\/users\/:id \(src\/server\.ts:5\)/);
  assert.match(r.issues[1].message, /POST \/api\/v1\/ghosts \(ghost\)/);
  const text = driftReportLines(r, loadContractDriftSettings(dir)).join('\n');
  assert.match(text, /API: 3 route\(s\) in code, 3 in the contract, 2 matched/);
  assert.match(text, /4 drift issue\(s\)\./);
  console.log('✔ base URL, parameter styles, missing routes and UI drift');

  const scoped = checkContractDrift(dir, { scope: ['src/components/'] });
  assert.deepEqual(scoped.issues.map((i) => i.kind), ['ui-missing-file', 'ui-missing-component']);
  console.log('✔ scope keeps only drift in the given files and drops missing routes');
}

{
  const dir = apiProject({ config: { contractDrift: { ignore: ['DELETE /api/v1/users/*', '/ghosts'] } } });
  assert.deepEqual(checkContractDrift(dir).issues.map((i) => i.kind), ['ui-missing-file', 'ui-missing-component']);
  const openapi = project({
    'src/s.ts': "import express from 'express';\nconst app = express();\napp.post('/pets', h);\n",
  }, { contract: { servers: [{ url: '/' }], paths: { '/pets': { post: {}, parameters: [] } } } });
  assert.equal(checkContractDrift(openapi).issues.length, 0);
  console.log('✔ ignore patterns and OpenAPI-style paths');
}

{
  const dir = project({ 'src/a.ts': "import express from 'express';\nexpress().get('/x', h);\n" });
  const r = checkContractDrift(dir);
  assert.equal(r.api.checked, false);
  assert.equal(r.api.reason, 'no API contract file');
  assert.equal(r.ui.reason, 'no UI spec file');
  assert.equal(r.issues.length, 0);
  const off = apiProject({ config: { parts: ['db'] } });
  assert.equal(checkContractDrift(off).api.reason, 'skipped');
  console.log('✔ missing contracts and parts that are off are skipped, not failed');
}

// ─── Backends nativ cannot read ───────────────────────────────────────────────
const USERS_CONTRACT = { endpoints: [{ id: 'list', method: 'GET', path: '/users' }] };
const unreadCases = [
  ['Python', 'FastAPI', { 'requirements.txt': 'fastapi==0.110\n', 'app/main.py': 'from fastapi import FastAPI\n' }],
  ['Python', 'Django', { 'pyproject.toml': '[project]\ndependencies = ["django>=5"]\n', 'manage.py': 'x = 1\n' }],
  ['Python', 'Flask', { 'requirements.txt': 'flask\n', 'app.py': 'from flask import Flask\n' }],
  ['Java', 'Spring Boot', {
    'pom.xml': '<dependency><artifactId>spring-boot-starter-web</artifactId></dependency>\n',
    'src/main/java/demo/App.java': 'class App {}\n',
  }],
  ['Ruby', 'Rails', { 'Gemfile': "gem 'rails'\n", 'app/controllers/users_controller.rb': 'class U; end\n' }],
  ['PHP', 'Laravel', {
    'composer.json': '{"require":{"laravel/framework":"^11.0"}}\n',
    'app/Http/Controllers/UserController.php': '<?php\n',
  }],
  ['C#', 'ASP.NET', {
    'Api/Api.csproj': '<Project Sdk="Microsoft.NET.Sdk.Web"></Project>\n',
    'Api/Program.cs': 'class Program {}\n',
  }],
  ['Rust', 'Axum', { 'Cargo.toml': '[dependencies]\naxum = "0.7"\n', 'src/main.rs': 'fn main() {}\n' }],
  ['Go', 'Gin', {
    'go.mod': 'module example\n\nrequire github.com/gin-gonic/gin v1.9.1\n',
    'main.go': 'package main\n',
  }],
];
for (const [language, framework, files] of unreadCases) {
  const dir = project(files, { contract: USERS_CONTRACT });
  const r = checkContractDrift(dir);
  assert.equal(r.api.checked, false, `${framework}: API not checked`);
  assert.deepEqual(r.api.notChecked, [language], `${framework}: language found`);
  assert.equal(r.api.reason, `${language} is not supported`);
  assert.deepEqual(r.issues, [], `${framework}: no missing route is reported`);
  const text = driftReportLines(r, loadContractDriftSettings(dir)).join('\n');
  assert.ok(text.includes(`API drift not checked: ${language} is not supported`), `${framework}: names the language`);
  assert.doesNotMatch(text, /No contract drift found/, `${framework}: no clean verdict`);
}
console.log('✔ FastAPI, Django, Flask, Spring Boot, Rails, Laravel, ASP.NET, Axum and Gin say not checked');

{
  const dir = project({
    'src/server.ts': "import express from 'express';\nconst app = express();\napp.get('/api/v1/users', list);\n"
      + "app.get('/undoc', h);\n",
    'requirements.txt': 'fastapi\n',
    'app/main.py': 'from fastapi import FastAPI\n',
  }, {
    contract: {
      endpoints: [
        { id: 'list', method: 'GET', path: '/api/v1/users' },
        { id: 'ghost', method: 'POST', path: '/api/v1/ghosts' },
      ],
    },
  });
  const r = checkContractDrift(dir);
  assert.equal(r.api.checked, true, 'JavaScript routes are still checked');
  assert.deepEqual(r.api.notChecked, ['Python']);
  assert.deepEqual(r.issues.map((i) => i.kind), ['undocumented-route'], 'the Python route is not a missing route');
  const text = driftReportLines(r, loadContractDriftSettings(dir)).join('\n');
  assert.match(text, /^API: 2 route\(s\) in code, 2 in the contract, 1 matched$/m);
  assert.match(text, /^API drift not checked: Python is not supported$/m);
  console.log('✔ mixed Express and FastAPI: Express is matched, Python is named as not checked');
}

{
  const dir = project({
    'scripts/import.py': 'print(1)\n',
    'requirements.txt': 'requests\n',
    'android/app/build.gradle': "plugins { id 'com.android.application' }\n",
    'android/app/src/main/java/Main.java': 'class Main {}\n',
    'src/server.ts': "import express from 'express';\nconst app = express();\napp.get('/api/v1/users', list);\n",
  }, { contract: { endpoints: [{ method: 'GET', path: '/api/v1/users' }] } });
  const r = checkContractDrift(dir);
  assert.equal(r.api.notChecked, undefined, 'a script folder and an Android app are not backends');
  assert.equal(r.api.checked, true);
  console.log('✔ a Python script folder and an Android app do not count as unread backends');
}

{
  const dir = project({
    'requirements.txt': 'fastapi\n',
    'app/main.py': 'from fastapi import FastAPI\n',
  }, { contract: USERS_CONTRACT, config: { contractDrift: { missingRoutes: 'block' } } });
  assert.deepEqual(contractDriftGate(dir).blocking, [], 'an unread backend blocks nothing');
  console.log('✔ missingRoutes block does not fire for an unread backend');
}

// ─── Gate modes ───────────────────────────────────────────────────────────────
function planFor(targetFiles) {
  return {
    projectName: 'drift', overallStatus: 'in_progress', activeMilestoneId: 'm1',
    lastUpdated: new Date().toISOString(),
    milestones: [{
      id: 'm1', name: 'M', status: 'in_progress',
      tasks: [{
        id: 't1', title: 'T', assignedSubagent: 'backend', dependencies: [], targetFiles,
        status: 'in_progress', verificationCommand: 'node -e "process.exit(0)"', notes: '',
      }],
    }],
  };
}

{
  const dir = apiProject({ plan: planFor(['src/server.ts']) });
  assert.equal(contractDriftGate(dir, { scope: ['src/server.ts'] }).warnings.length, 1);
  const batch = await verifyBatch(dir, { taskId: 't1' });
  assert.equal(batch.passed, 1, 'warn mode keeps the task passing');
  assert.equal(batch.tasks[0].result.contractDrift.warnings[0].kind, 'undocumented-route');

  const blocked = apiProject({ plan: planFor(['src/server.ts']), config: { contractDrift: { mode: 'block' } } });
  const failed = await verifyBatch(blocked, { taskId: 't1' });
  assert.equal(failed.failed, 1, 'block mode fails the task');
  assert.match(failed.tasks[0].result.error, /Contract drift check failed: 1 issue/);

  const clean = apiProject({ plan: planFor(['src/other.ts']), config: { contractDrift: { mode: 'block' } } });
  assert.equal((await verifyBatch(clean, { taskId: 't1' })).passed, 1, 'drift outside the task does not block it');

  const off = apiProject({ config: { contractDrift: { mode: 'off', missingRoutes: 'off' } } });
  assert.equal(contractDriftGate(off), null);
  console.log('✔ task complete gate: warn, block, scope and off');
}

// ─── Milestone check ──────────────────────────────────────────────────────────
{
  const dir = apiProject({ config: { contractDrift: { mode: 'warn', missingRoutes: 'block' } } });
  const lines = milestoneDrift(dir);
  assert.equal(lines.blocking.length, 1);
  assert.match(lines.blocking[0], /^contract drift: POST \/api\/v1\/ghosts/);
  assert.equal(lines.warnings.length, 3);

  const prompts = [];
  const architect = [];
  const deps = (drift) => ({
    verify: async () => ({ failed: 0, tasks: [] }),
    role: async (input) => {
      prompts.push(input.prompt);
      return { status: 'done', text: 'VERDICT {"verdict":"pass","summary":"fine","findings":[]}' };
    },
    architect: async (p) => {
      architect.push(p);
      return '{"tasks":[]}';
    },
    addTask: async () => null,
    digest: () => {},
    drift: () => drift,
  });
  const opts = { root: '.', cwd: '.', milestoneId: 'm1', tasksSummary: '', baseRef: 'a', branch: 'b', fixRounds: 0 };
  const passed = await checkMilestone(opts, deps({ blocking: [], warnings: ['contract drift: w'] }));
  assert.equal(passed.status, 'pass', 'warnings alone pass');
  assert.match(prompts[0], /Contract drift found by nativ:\ncontract drift: w/);
  const held = await checkMilestone(opts, deps({ blocking: ['contract drift: b'], warnings: [] }));
  assert.equal(held.status, 'hold', 'blocking drift fails the check');
  assert.match(architect[0], /contract drift: b/, 'the fix round sees the drift');
  console.log('✔ milestone check: blocking drift fails it and reaches the fix round');
}

// ─── Worktree merge ───────────────────────────────────────────────────────────
{
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nativ-drift-wt-'));
  temps.push(dir);
  const git = (cmd, cwd = dir) => execSync(cmd, { cwd, stdio: 'ignore' });
  git('git init');
  git('git config user.name "Test Runner"');
  git('git config user.email "test@nativ.dev"');
  write(dir, '.gitignore', '.ai/\n.worktrees/\n.nativ/\n');
  write(dir, 'src/server.ts', "import express from 'express';\nconst app = express();\napp.get('/health', h);\n");
  git('git add . && git commit -m init');
  write(dir, '.ai/api_contracts.json', JSON.stringify({ endpoints: [{ method: 'GET', path: '/health' }] }));
  write(dir, '.nativ/config.json', JSON.stringify({ contractDrift: { mode: 'block' } }));
  const plan = planFor(['src/admin.ts']);
  plan.milestones[0].tasks[0].status = 'completed';
  write(dir, '.ai/master_plan.json', JSON.stringify(plan));

  const created = await worktreeCreate('t1', dir, { json: true });
  assert.ok(!created.failed, 'worktree created');
  const wt = path.join(dir, '.worktrees', 'task-t1');
  write(wt, 'src/admin.ts', "import express from 'express';\nconst r = express.Router();\nr.post('/admin/reset', h);\n");
  git('git add . && git commit -m admin', wt);

  // The gate itself enforces drift in block mode, so it runs in warn mode first.
  write(dir, '.nativ/config.json', JSON.stringify({ contractDrift: { mode: 'warn' } }));
  // A real gate run leaves the check record the merge rule needs, so drift is the only refusal.
  const ran = await runGate({ taskId: 't1', root: wt }, plan.milestones[0].tasks[0], dir, wt);
  assert.ok(!('stop' in ran), `the gate must pass: ${JSON.stringify(ran)}`);

  write(dir, '.nativ/config.json', JSON.stringify({ contractDrift: { mode: 'block' } }));
  const rejected = await worktreeMerge('t1', dir, { json: true });
  assert.equal(rejected.failed, true, 'block mode rejects the merge');
  const refusal = rejected.lines.map((l) => l.text).join('\n');
  assert.ok(refusal.includes('contract drift'), `refused for contract drift: ${refusal}`);
  assert.ok(fs.existsSync(wt), 'the worktree is kept');

  write(dir, '.nativ/config.json', JSON.stringify({ contractDrift: { mode: 'warn' } }));
  const merged = await worktreeMerge('t1', dir, { json: true });
  assert.ok(!merged.failed, 'warn mode merges');
  assert.equal(merged.result.contractDrift[0].path, '/admin/reset');
  const { mergeDriftGate } = await import('../dist/modules/guards/index.js');
  assert.equal(mergeDriftGate(dir, 'gone', ['src/admin.ts']), null, 'no worktree: the merge gate does not judge the main tree');
  console.log('✔ worktree merge gate: block rejects, warn merges and reports');
}

for (const dir of temps) fs.rmSync(dir, { recursive: true, force: true });
console.log('--- Contract Drift Tests Passed ---');
