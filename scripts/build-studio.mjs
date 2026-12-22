// Builds the Studio into dist/studio (host.mjs, web/, THIRD_PARTY_LICENSES.md) so the npm
// package ships it ready. `--check` builds nothing and only validates an existing dist/studio.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { gzipSync } from 'node:zlib';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const studioDir = path.join(root, 'studio');
const outDir = path.join(root, 'dist', 'studio');
const MAX_GZIP_BYTES = 2 * 1024 * 1024;
const REQUIRED = [
  'host.mjs', 'web/index.html', 'web/sw.js', 'web/manifest.webmanifest', 'THIRD_PARTY_LICENSES.md',
];

function listFiles(dir, base = dir) {
  const found = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) found.push(...listFiles(full, base));
    else found.push(path.relative(base, full).split(path.sep).join('/'));
  }
  return found;
}

// Asset paths named by index.html that are local (not a URL, data URI or fragment).
function localAssets(html) {
  const refs = [...html.matchAll(/\b(?:src|href)=["']([^"']+)["']/g)].map((m) => m[1]);
  return refs.filter((ref) => !/^([a-z][a-z0-9+.-]*:|\/\/|#)/i.test(ref));
}

// Pure check of a dist/studio folder: { ok, problems, files, rawBytes, gzipBytes }.
export function checkStudioDir(dir) {
  const problems = [];
  const files = fs.existsSync(dir) ? listFiles(dir) : [];
  for (const required of REQUIRED) {
    if (!files.includes(required)) problems.push(`Missing ${required} in ${dir}.`);
  }
  if (files.includes('web/index.html')) {
    const html = fs.readFileSync(path.join(dir, 'web', 'index.html'), 'utf8');
    for (const ref of localAssets(html)) {
      const clean = ref.split(/[?#]/)[0].replace(/^\.?\//, '');
      if (!files.includes(`web/${clean}`)) problems.push(`index.html names ${ref} but it is not there.`);
    }
  }
  const shipsWorkbox = files.some((file) => /(^|\/)workbox-[^/]*\.js$/.test(file));
  if (shipsWorkbox && files.includes('THIRD_PARTY_LICENSES.md')) {
    const licenses = fs.readFileSync(path.join(dir, 'THIRD_PARTY_LICENSES.md'), 'utf8');
    if (!/^## workbox-/m.test(licenses)) {
      problems.push('A workbox-*.js file ships but THIRD_PARTY_LICENSES.md has no workbox section.');
    }
  }
  for (const file of files) {
    if (file.endsWith('.map')) problems.push(`Source map ${file} must not ship.`);
    if (file.endsWith('.tsx')) problems.push(`Source file ${file} must not ship.`);
  }
  let rawBytes = 0;
  let gzipBytes = 0;
  for (const file of files) {
    const data = fs.readFileSync(path.join(dir, file));
    rawBytes += data.length;
    gzipBytes += gzipSync(data).length;
  }
  if (gzipBytes > MAX_GZIP_BYTES) {
    problems.push(`Gzipped size ${gzipBytes} bytes is above the ${MAX_GZIP_BYTES} byte limit.`);
  }
  return { ok: problems.length === 0, problems, files: files.length, rawBytes, gzipBytes };
}

const kb = (bytes) => `${(bytes / 1024).toFixed(1)} KB`;

function fail(message) {
  console.error(message);
  process.exit(1);
}

function runCheck() {
  const result = checkStudioDir(outDir);
  if (!result.ok) fail(result.problems.join('\n'));
  console.log(`dist/studio: ${result.files} files, ${kb(result.rawBytes)} raw, ${kb(result.gzipBytes)} gzipped`);
}

// On Windows npm is npm.cmd and needs a shell.
function runStudioBuild() {
  execFileSync(process.platform === 'win32' ? 'npm.cmd' : 'npm', ['--prefix', studioDir, 'run', 'build'], {
    cwd: root, shell: process.platform === 'win32', stdio: 'inherit',
  });
}

// A second Vite build with build.license on, written to a temp folder, only to read its report.
async function viteLicenseReport() {
  const viteEntry = path.join(studioDir, 'node_modules', 'vite', 'dist', 'node', 'index.js');
  const { build } = await import(pathToFileURL(viteEntry).href);
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'nativ-studio-license-'));
  try {
    await build({
      root: studioDir, logLevel: 'warn', build: { license: true, outDir: tmp, emptyOutDir: true },
    });
    return fs.readFileSync(path.join(tmp, '.vite', 'license.md'), 'utf8');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

// Vite reports JS packages; the Inter font is pulled in by CSS, so its license is read from disk.
function fontLicenseSection(webDir) {
  const usesInter = listFiles(webDir).some((file) => /inter.*\.woff2$/i.test(file));
  if (!usesInter) return '';
  const pkgDir = path.join(studioDir, 'node_modules', '@fontsource-variable', 'inter');
  const version = JSON.parse(fs.readFileSync(path.join(pkgDir, 'package.json'), 'utf8')).version;
  const text = fs.readFileSync(path.join(pkgDir, 'LICENSE'), 'utf8').trim();
  return `\n## @fontsource-variable/inter - ${version} (OFL-1.1)\n\n${text}\n`;
}

// Workbox leaves "workbox:<name>:<version>" markers in the code it ships in sw.js and workbox-*.js.
export function workboxPackages(webDir) {
  const files = listFiles(webDir).filter((file) => /(^|\/)(sw|workbox-[^/]*)\.js$/.test(file));
  const found = new Map();
  for (const file of files) {
    const code = fs.readFileSync(path.join(webDir, file), 'utf8');
    const markers = [...code.matchAll(/workbox:([a-z-]+):(\d[\w.-]*)/g)];
    if (markers.length === 0 && /workbox-[^/]*\.js$/.test(file)) {
      throw new Error(`${file} ships Workbox code but has no workbox:<name>:<version> marker.`);
    }
    for (const [, name, version] of markers) found.set(`workbox-${name}`, version);
  }
  return [...found].map(([name, version]) => ({ name, version }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

function workboxLicenseSection(webDir) {
  const sections = workboxPackages(webDir).map(({ name }) => {
    const pkgDir = path.join(studioDir, 'node_modules', name);
    if (!fs.existsSync(pkgDir)) fail(`Workbox package ${name} is not in studio/node_modules.`);
    const pkg = JSON.parse(fs.readFileSync(path.join(pkgDir, 'package.json'), 'utf8'));
    if (!pkg.license) fail(`Workbox package ${name} declares no license.`);
    const licenseFile = ['LICENSE', 'LICENSE.md', 'LICENSE.txt']
      .map((file) => path.join(pkgDir, file))
      .find((file) => fs.existsSync(file));
    if (!licenseFile) fail(`Workbox package ${name} has no license file.`);
    const text = fs.readFileSync(licenseFile, 'utf8').trim();
    return `\n## ${name} - ${pkg.version} (${pkg.license})\n\n${text}\n`;
  });
  return sections.join('');
}

function assertLicenseText(report) {
  const sections = report.split(/^## /m).slice(1);
  if (sections.length === 0) fail('The Studio license report lists no packages.');
  for (const section of sections) {
    const [heading, ...body] = section.split('\n');
    const license = heading.match(/\(([^)]*)\)\s*$/)?.[1] ?? '';
    if (!license || /unknown/i.test(license)) fail(`Package ${heading} has no known license.`);
    if (body.join('\n').trim().length < 50) fail(`Package ${heading} has no license text.`);
  }
}

async function bundleHost(target) {
  const esbuild = await import('esbuild');
  const result = await esbuild.build({
    entryPoints: [path.join(studioDir, 'host', 'child.ts')],
    outfile: target,
    bundle: true,
    platform: 'node',
    format: 'esm',
    target: 'node20',
    sourcemap: false,
    external: ['zod', 'web-push'],
    metafile: true,
    logLevel: 'warning',
  });
  const bundled = Object.keys(result.metafile.inputs).filter((file) => file.includes('node_modules'));
  if (bundled.length > 0) fail(`host.mjs bundles third-party code: ${bundled[0]}`);
}

async function runBuild() {
  if (!fs.existsSync(path.join(studioDir, 'node_modules'))) {
    fail('studio/node_modules is missing. Run: npm --prefix studio ci');
  }
  runStudioBuild();
  const report = await viteLicenseReport();
  fs.rmSync(outDir, { recursive: true, force: true });
  fs.mkdirSync(outDir, { recursive: true });
  const webDir = path.join(outDir, 'web');
  fs.cpSync(path.join(studioDir, 'dist'), webDir, { recursive: true });
  await bundleHost(path.join(outDir, 'host.mjs'));
  const licenses = report.trimEnd() + '\n' + fontLicenseSection(webDir)
    + workboxLicenseSection(webDir);
  assertLicenseText(licenses);
  fs.writeFileSync(path.join(outDir, 'THIRD_PARTY_LICENSES.md'), licenses);
  runCheck();
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv.includes('--check')) runCheck();
  else await runBuild();
}
