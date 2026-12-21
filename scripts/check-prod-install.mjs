// Packs the package and installs it with --omit=dev into a temp prefix, then fails when a UI
// or build tool came along. Needs network, so it is not part of the unit suite.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const FORBIDDEN = [
  /^react$/, /^react-dom$/, /^vite$/, /^storybook$/, /^@storybook\//, /^playwright$/,
  /^@playwright\//, /^typescript$/, /^tsx$/, /^esbuild$/,
];

// On Windows npm is npm.cmd and needs a shell, so callers pass folders as cwd, never as arguments.
const npm = (args, cwd) => execFileSync(process.platform === 'win32' ? 'npm.cmd' : 'npm', args, {
  cwd, shell: process.platform === 'win32', encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'],
});

// Every package folder under node_modules, nested ones included: [name, folder].
function installedPackages(modulesDir) {
  const found = [];
  for (const entry of fs.readdirSync(modulesDir, { withFileTypes: true })) {
    if (entry.name.startsWith('.') || !entry.isDirectory()) continue;
    const dir = path.join(modulesDir, entry.name);
    const folders = entry.name.startsWith('@')
      ? fs.readdirSync(dir).map((name) => [`${entry.name}/${name}`, path.join(dir, name)])
      : [[entry.name, dir]];
    for (const [name, folder] of folders) {
      found.push([name, folder]);
      const nested = path.join(folder, 'node_modules');
      if (fs.existsSync(nested)) found.push(...installedPackages(nested));
    }
  }
  return found;
}

function sizeOf(dir) {
  let total = 0;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    total += entry.isDirectory() ? sizeOf(full) : fs.lstatSync(full).size;
  }
  return total;
}

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'nativ-prod-install-'));
try {
  const packOut = npm(['pack', '--json', '--ignore-scripts'], root);
  const tarName = JSON.parse(packOut)[0].filename;
  const tarball = path.join(tmp, tarName);
  fs.renameSync(path.join(root, tarName), tarball);
  const prefix = path.join(tmp, 'prefix');
  fs.mkdirSync(prefix);
  fs.writeFileSync(path.join(prefix, 'package.json'), '{"name":"prod-check","private":true}\n');
  npm(['install', '--omit=dev', '--ignore-scripts', '--no-audit', '--no-fund', path.join('..', tarName)], prefix);

  const modules = path.join(prefix, 'node_modules');
  const packages = installedPackages(modules);
  const bad = packages.filter(([name]) => FORBIDDEN.some((re) => re.test(name)));
  const mb = (sizeOf(modules) / 1024 / 1024).toFixed(1);
  console.log(`installed ${packages.length} packages, ${mb} MB`);
  if (bad.length > 0) {
    console.error(`dev or UI packages in a production install: ${bad.map(([n]) => n).join(', ')}`);
    process.exitCode = 1;
  }
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
