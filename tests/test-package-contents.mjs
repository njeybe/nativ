// The published package carries no Studio source, UI config or UI dependency.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const EXPECTED_FILES = ['dist', 'data', 'bin', 'templates', 'packs', 'plugin', 'CHANGELOG.md'];
const FORBIDDEN_DEPS = [
  /^react$/, /^react-dom$/, /^vite$/, /^storybook$/, /^@storybook\//, /^@playwright\//,
  /^lucide-react$/, /^@radix-ui\//, /^web-push$/,
];
const UI_CONFIG = /(^|\/)(vite|storybook|playwright)\.config\.[cm]?[jt]s$|(^|\/)\.storybook\//;

const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
assert.deepEqual(pkg.files, EXPECTED_FILES, 'package.json files lists only the shipped folders');

for (const name of Object.keys(pkg.dependencies ?? {})) {
  assert.ok(!FORBIDDEN_DEPS.some((re) => re.test(name)), `dependency ${name} is a UI dependency`);
}

const npmBin = process.platform === 'win32' ? 'npm.cmd' : 'npm';
const out = execFileSync(npmBin, ['pack', '--dry-run', '--json', '--ignore-scripts'], {
  cwd: root, shell: process.platform === 'win32', encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'],
});
const packed = JSON.parse(out)[0].files.map((file) => file.path);
assert.ok(packed.length > 0, 'pack lists files');

assert.deepEqual(packed.filter((p) => p === 'studio' || p.startsWith('studio/')), [], 'no studio/');
assert.deepEqual(packed.filter((p) => p.endsWith('.tsx')), [], 'no .tsx files');
assert.deepEqual(packed.filter((p) => UI_CONFIG.test(p)), [], 'no vite, storybook or playwright config');

console.log('  ok package-contents');
