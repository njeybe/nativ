import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { runAcceptance } from '../dist/core/acceptance/run.js';
import { MISSING_TOOL_MESSAGE } from '../dist/core/acceptance/journey-run.js';

process.env.NATIV_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'journey-run-home-'));
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'journey-run-'));

const APP = `require('node:http').createServer((req, res) => res.end('hello'))
  .listen(Number(process.env.PORT), '127.0.0.1');\n`;
const STAND_IN = `
const fs = require('node:fs');
const path = require('node:path');
const dir = process.env.NATIV_JOURNEY_DIR;
fetch(process.env.NATIV_JOURNEY_URL).then((r) => r.text()).then((body) => {
  fs.mkdirSync('reports', { recursive: true });
  fs.writeFileSync(path.join(dir, 'shot.png'), Buffer.alloc(20));
  fs.writeFileSync(path.join(dir, 'notes.txt'), 'ignored');
  const ok = body === 'hello';
  const fail = ok ? '' : '<failure message="wrong body"/>';
  fs.writeFileSync('reports/j.xml',
    '<testsuite><testcase name="lockout shows message">' + fail + '</testcase></testsuite>');
  process.exit(ok ? 0 : 1);
});
`;

function project(dev) {
  const root = tmp();
  fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({ scripts: { dev } }));
  fs.writeFileSync(path.join(root, 'app.js'), APP);
  fs.writeFileSync(path.join(root, 'crash.js'), "console.log('boom'); process.exit(3);\n");
  fs.writeFileSync(path.join(root, 'stand-in.js'), STAND_IN);
  return root;
}

const task = (kind = 'journey') => ({
  id: 'task-1',
  acceptanceCriteria: ['AC-01: Lock the account'],
  targetFiles: [],
  acceptanceMap: {
    checks: {
      lockout: {
        run: 'node stand-in.js',
        kind,
        report: { format: 'junit', path: 'reports/j.xml' },
        journey: { feature: 'login', driver: 'web' },
      },
    },
    criteria: { 'AC-01': { evidence: [{ check: 'lockout', tests: ['lockout'] }], kind: 'integration' } },
  },
});

const run = (root, t, extra = {}) => runAcceptance(t, {
  cwd: root, configDir: root, timeout: 20000, detectTool: () => true, ...extra,
});

// AC-03: a stand-in tool passes, the readers judge it, artifacts are kept
const good = project('node app.js');
const report = await run(good, task());
assert.equal(report.results[0].outcome, 'passed', report.results[0].reason);
assert.deepEqual(report.checks[0].artifacts.map((a) => a.file), ['shot.png']);
assert.ok(report.at);

// AC-01: a missing tool is missing, with the install message, and nothing is installed
const absent = await run(good, task(), { detectTool: () => false });
assert.equal(absent.results[0].outcome, 'missing');
assert.equal(absent.results[0].reason, MISSING_TOOL_MESSAGE);
assert.match(absent.results[0].reason, /Playwright/);
assert.match(absent.results[0].reason, /npm i -D @playwright\/test/);
assert.ok(!fs.existsSync(path.join(good, 'node_modules')));
const real = await run(good, task(), { detectTool: undefined });
assert.equal(real.results[0].outcome, 'missing');

// AC-02: an app that never starts fails at the driver step
const broken = project('node crash.js');
const failedRun = await run(broken, task());
assert.equal(failedRun.results[0].outcome, 'failed');
assert.match(failedRun.results[0].reason, /journey driver step ready failed/);

// the app stops during the run
const dies = project('node app.js');
fs.writeFileSync(path.join(dies, 'stand-in.js'),
  'fetch(process.env.NATIV_JOURNEY_URL).finally(() => process.exit(1));\n');
fs.writeFileSync(path.join(dies, 'app.js'),
  APP.replace("res.end('hello')", "{ res.end('x'); process.exit(0); }"));
const stopped = await run(dies, task());
assert.equal(stopped.results[0].outcome, 'failed');
assert.match(stopped.results[0].reason, /the app stopped during the journey/);

// a failing case is failed and still keeps its artifact
const wrong = project('node app.js');
fs.writeFileSync(path.join(wrong, 'app.js'), APP.replace('hello', 'nope'));
const bad = await run(wrong, task());
assert.equal(bad.results[0].outcome, 'failed');
assert.match(bad.results[0].reason, /wrong body/);
assert.equal(bad.checks[0].artifacts.length, 1);

// AC-04: other kinds run as before and never touch the driver
const plain = project('node crash.js');
fs.writeFileSync(path.join(plain, 'stand-in.js'),
  "require('node:fs').mkdirSync('reports', { recursive: true });"
  + "require('node:fs').writeFileSync('reports/j.xml',"
  + "'<testsuite><testcase name=\"lockout ok\"/></testsuite>');\n");
const other = await run(plain, task('integration'), { detectTool: () => false });
assert.equal(other.results[0].outcome, 'passed', other.results[0].reason);
assert.equal(other.checks[0].artifacts, undefined);

console.log('journey run ok');
