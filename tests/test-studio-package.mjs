// The Studio package check, run on temp folders only so it passes where the Studio was never built.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { checkStudioDir, workboxPackages } from '../scripts/build-studio.mjs';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'nativ-studio-package-'));
let count = 0;

function put(dir, file, content = 'x') {
  const full = path.join(dir, file);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, content);
}

function goodFolder() {
  const dir = path.join(tmp, `case-${count++}`);
  put(dir, 'host.mjs', 'export {};');
  put(dir, 'web/index.html', '<script src="/assets/app.js"></script><link href="./style.css">');
  put(dir, 'web/assets/app.js', 'console.log(1)');
  put(dir, 'web/style.css', 'a{}');
  put(dir, 'web/sw.js', 'self');
  put(dir, 'web/manifest.webmanifest', '{}');
  put(dir, 'THIRD_PARTY_LICENSES.md', '# Licenses');
  return dir;
}

function problemsOf(dir) {
  const result = checkStudioDir(dir);
  assert.equal(result.ok, false);
  return result.problems.join('\n');
}

try {
  const good = checkStudioDir(goodFolder());
  assert.equal(good.ok, true, good.problems.join('\n'));
  assert.equal(good.files, 7);
  assert.ok(good.rawBytes > 0 && good.gzipBytes > 0);

  assert.match(problemsOf(path.join(tmp, 'absent')), /Missing host\.mjs/);

  for (const file of ['host.mjs', 'web/sw.js', 'web/manifest.webmanifest', 'THIRD_PARTY_LICENSES.md']) {
    const dir = goodFolder();
    fs.rmSync(path.join(dir, file));
    assert.match(problemsOf(dir), new RegExp(`Missing ${file.replace('.', '\\.')}`));
  }

  const noIndex = goodFolder();
  fs.rmSync(path.join(noIndex, 'web/index.html'));
  assert.match(problemsOf(noIndex), /Missing web\/index\.html/);

  const broken = goodFolder();
  fs.rmSync(path.join(broken, 'web/assets/app.js'));
  assert.match(problemsOf(broken), /index\.html names \/assets\/app\.js/);

  const mapped = goodFolder();
  put(mapped, 'web/assets/app.js.map', '{}');
  assert.match(problemsOf(mapped), /Source map web\/assets\/app\.js\.map/);

  const source = goodFolder();
  put(source, 'web/App.tsx', 'x');
  assert.match(problemsOf(source), /Source file web\/App\.tsx/);

  const big = goodFolder();
  put(big, 'web/assets/big.bin', randomBytes(2.5 * 1024 * 1024));
  assert.match(problemsOf(big), /above the 2097152 byte limit/);

  const noSection = goodFolder();
  put(noSection, 'web/workbox-abc.js', 'try{self["workbox:core:7.4.0"]&&_()}catch(e){}');
  assert.match(problemsOf(noSection), /no workbox section/);

  const withSection = goodFolder();
  put(withSection, 'web/workbox-abc.js', 'x');
  put(withSection, 'THIRD_PARTY_LICENSES.md', '# Licenses\n\n## workbox-core - 7.4.0 (MIT)\n');
  assert.equal(checkStudioDir(withSection).ok, true);

  const markers = goodFolder();
  put(markers, 'web/sw.js', 'self["workbox:precaching:7.4.0"];self["workbox:core:7.4.0"]');
  put(markers, 'web/workbox-abc.js', 'self["workbox:routing:7.4.0"]');
  assert.deepEqual(workboxPackages(path.join(markers, 'web')), [
    { name: 'workbox-core', version: '7.4.0' },
    { name: 'workbox-precaching', version: '7.4.0' },
    { name: 'workbox-routing', version: '7.4.0' },
  ]);

  const unmarked = goodFolder();
  put(unmarked, 'web/workbox-abc.js', 'no marker here');
  assert.throws(() => workboxPackages(path.join(unmarked, 'web')), /no workbox:<name>:<version> marker/);
  console.log('studio package check ok');
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
