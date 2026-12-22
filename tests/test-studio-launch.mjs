// Studio launch: per-platform browser command and the plain, linkable URL line.
import assert from 'node:assert/strict';
import { browserCommand, isWsl, launchLines, windowsOpener } from '../dist/commands/db.js';

const PS = '/mnt/c/Windows/System32/WindowsPowerShell/v1.0/powershell.exe';

let failures = 0;
function test(name, fn) {
  try {
    fn();
    console.log(`  ok  ${name}`);
  } catch (err) {
    failures++;
    console.log(`  FAIL ${name}\n       ${err.message}`);
  }
}

const URL_KEYED = 'http://127.0.0.1:4983/?key=abc123=xyz';

test('win32 uses cmd start with quoted title and URL', () => {
  const c = browserCommand(URL_KEYED, 'win32');
  assert.equal(c.command, 'cmd');
  assert.deepEqual(c.args, ['/c', 'start', '""', `"${URL_KEYED}"`]);
});

test('win32 keeps ? and = intact in the arguments', () => {
  const c = browserCommand(URL_KEYED, 'win32');
  assert.ok(c.args[3].includes('?key=abc123=xyz'));
});

test('win32 options set windowsVerbatimArguments and hide the window', () => {
  const { options } = browserCommand(URL_KEYED, 'win32');
  assert.equal(options.windowsVerbatimArguments, true);
  assert.equal(options.windowsHide, true);
  assert.equal(options.detached, true);
  assert.equal(options.stdio, 'ignore');
});

test('darwin uses open with the bare URL', () => {
  const c = browserCommand(URL_KEYED, 'darwin');
  assert.equal(c.command, 'open');
  assert.deepEqual(c.args, [URL_KEYED]);
});

test('linux uses xdg-open with the bare URL', () => {
  const c = browserCommand(URL_KEYED, 'linux');
  assert.equal(c.command, 'xdg-open');
  assert.deepEqual(c.args, [URL_KEYED]);
});

test('non-win32 options do not set windowsVerbatimArguments', () => {
  assert.notEqual(browserCommand(URL_KEYED, 'linux').options.windowsVerbatimArguments, true);
});

test('WSL uses the full PowerShell path with Start-Process', () => {
  const c = browserCommand(URL_KEYED, 'linux', PS);
  assert.equal(c.command, PS);
  assert.deepEqual(c.args, [
    '-NoProfile',
    '-NonInteractive',
    '-Command',
    `Start-Process '${URL_KEYED}'`,
  ]);
});

test('WSL doubles single quotes in the URL', () => {
  const c = browserCommand("http://127.0.0.1:4983/?a='b", 'linux', PS);
  assert.equal(c.args[3], "Start-Process 'http://127.0.0.1:4983/?a=''b'");
});

test('non-http URLs are refused on every platform', () => {
  for (const platform of ['win32', 'darwin', 'linux']) {
    assert.throws(() => browserCommand('file:///etc/passwd', platform));
  }
  assert.throws(() => browserCommand('javascript:alert(1)', 'linux', PS));
});

test('windowsOpener returns the full path on WSL when the file exists', () => {
  assert.equal(windowsOpener(true, (file) => file === PS), PS);
});

test('windowsOpener is null on WSL without the file, so xdg-open is used', () => {
  assert.equal(windowsOpener(true, () => false), null);
  assert.equal(browserCommand(URL_KEYED, 'linux', null).command, 'xdg-open');
});

test('windowsOpener is null outside WSL without calling exists', () => {
  let called = false;
  assert.equal(windowsOpener(false, () => (called = true)), null);
  assert.equal(called, false);
});

test('isWsl detects WSL 1, WSL 2 and plain Linux', () => {
  assert.equal(isWsl({ WSL_DISTRO_NAME: 'Ubuntu' }, '5.15.0-generic'), true);
  assert.equal(isWsl({}, '4.4.0-19041-Microsoft'), true);
  assert.equal(isWsl({}, '6.18.58.1-microsoft-standard-WSL2'), true);
  assert.equal(isWsl({}, '6.8.0-45-generic'), false);
});

test('URL line has no ANSI escape and nothing after the URL', () => {
  const lines = launchLines(URL_KEYED, true);
  assert.equal(lines[0], '  Open the Studio:');
  assert.equal(lines[1], URL_KEYED);
  assert.equal(lines.length, 2);
  assert.ok(!/\u001b/.test(lines[1]));
});

test('headless start adds the note line after the URL', () => {
  const lines = launchLines('http://127.0.0.1:4983/', false);
  assert.equal(lines[1], 'http://127.0.0.1:4983/');
  assert.equal(lines.length, 3);
  assert.match(lines[2], /Headless start/);
});

if (failures) {
  console.log(`\n${failures} studio-launch test(s) failed.`);
  process.exit(1);
}
console.log('\nstudio-launch: all tests passed.');
