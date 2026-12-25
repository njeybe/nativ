// nativ dev link, unlink and status against a temp HOME, a fake clone and a fake npm.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dev = await import(pathToFileURL(path.join(root, 'dist', 'commands', 'dev.js')).href);

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'nativ-dev-link-'));
const home = path.join(tmp, 'home');
const clone = path.join(tmp, 'clone');
const install = path.join(tmp, 'plugin-install');
fs.mkdirSync(path.join(clone, 'bin'), { recursive: true });
fs.mkdirSync(path.join(install, 'bin'), { recursive: true });
fs.mkdirSync(path.join(home, '.claude', 'plugins'), { recursive: true });
fs.writeFileSync(path.join(clone, 'package.json'), JSON.stringify({ name: '@njeybe/nativ' }));
fs.writeFileSync(path.join(clone, 'bin', 'cli.js'), '// cli\n');
fs.writeFileSync(path.join(install, 'bin', 'nativ.mjs'), '// bundle\n');
fs.writeFileSync(
  path.join(home, '.claude', 'plugins', 'installed_plugins.json'),
  JSON.stringify({ version: 2, plugins: { 'nativ@market': [{ installPath: install }] } }),
);
const bin = path.join(install, 'bin', 'nativ.mjs');
const globalRoot = path.join(tmp, 'global');
fs.mkdirSync(path.join(globalRoot, '@njeybe'), { recursive: true });

const calls = [];
const lines = [];
const run = (command, args) => {
  calls.push([command, ...args].join(' '));
  const linked = path.join(globalRoot, '@njeybe', 'nativ');
  if (args[0] === 'link' && !fs.existsSync(linked)) fs.symlinkSync(clone, linked, 'dir');
  if (args[0] === 'unlink') fs.rmSync(path.join(globalRoot, '@njeybe', 'nativ'), { force: true });
  return args[0] === 'root' ? `${globalRoot}\n` : '';
};
const deps = (cwd = clone) => ({ home, cwd, run, log: (l) => lines.push(l) });

// Refuses outside a clone.
assert.throws(() => dev.devLink(deps(tmp)), /clone/);
assert.equal(calls.length, 0, 'no npm outside a clone');

// Link keeps the bundle once and writes the shim.
dev.devLink(deps());
assert.ok(fs.readFileSync(bin, 'utf8').includes('bin/cli.js'), 'shim imports the clone');
assert.equal(fs.readFileSync(`${bin}.release`, 'utf8'), '// bundle\n');
assert.deepEqual(calls, ['npm link']);

// Link again never overwrites the kept bundle with the shim.
dev.devLink(deps());
assert.equal(fs.readFileSync(`${bin}.release`, 'utf8'), '// bundle\n');

// Status reads the clone.
lines.length = 0;
dev.devStatus(deps());
assert.match(lines.join('\n'), /nativ command:\s+clone/);
assert.match(lines.join('\n'), /hooks:\s+clone/);

// A plugin update puts a new bundle back; link redoes the shim and keeps the new bundle.
fs.writeFileSync(bin, '// bundle v2\n');
dev.devLink(deps());
assert.equal(fs.readFileSync(`${bin}.release`, 'utf8'), '// bundle v2\n');
assert.ok(fs.readFileSync(bin, 'utf8').includes('bin/cli.js'));

// Unlink restores the bundle and the published package.
dev.devUnlink(deps());
assert.equal(fs.readFileSync(bin, 'utf8'), '// bundle v2\n');
assert.ok(!fs.existsSync(`${bin}.release`));
assert.ok(calls.includes('npm unlink -g @njeybe/nativ'));
lines.length = 0;
dev.devStatus(deps());
assert.match(lines.join('\n'), /hooks:\s+bundle/);

// A hand-made link file without the mark keeps the existing backup; unlink restores it.
const realBundle = '// real bundle\n'.repeat(500);
fs.writeFileSync(`${bin}.release`, realBundle);
const cliHref = pathToFileURL(path.join(clone, 'bin', 'cli.js')).href;
fs.writeFileSync(bin, `import ${JSON.stringify(cliHref)};\n`);
lines.length = 0;
dev.devStatus(deps());
assert.match(lines.join('\n'), /hooks:\s+clone/);
dev.devLink(deps());
assert.equal(fs.readFileSync(`${bin}.release`, 'utf8'), realBundle, 'backup kept byte for byte');
dev.devUnlink(deps());
assert.equal(fs.readFileSync(bin, 'utf8'), realBundle);

// A large published bundle that contains the mark text in its body is not a shim.
const markText = '// nativ dev link: imports the clone, undo with nativ dev unlink';
const bigBundle = `// bundle\n${'code();\n'.repeat(500)}const m = ${JSON.stringify(markText)};\n`;
fs.rmSync(`${bin}.release`, { force: true });
fs.writeFileSync(bin, bigBundle);
lines.length = 0;
dev.devStatus(deps());
assert.match(lines.join('\n'), /hooks:\s+bundle/);
assert.match(lines.join('\n'), /MCP server:\s+bundle/);
dev.devLink(deps());
assert.equal(fs.readFileSync(`${bin}.release`, 'utf8'), bigBundle, 'bundle saved as .release');
assert.ok(fs.readFileSync(bin, 'utf8').startsWith(markText), 'shim written');

// A real shim still reads as the clone.
lines.length = 0;
dev.devStatus(deps());
assert.match(lines.join('\n'), /hooks:\s+clone/);

fs.rmSync(tmp, { recursive: true, force: true });
console.log('dev link ok');
