import { runSync } from '../modules/state/index.js';

// OS credential store for provider API keys. The secret goes on stdin only.
// Commands follow docs/provider-clis.md#system-credential-store.

export type StoreResult = 'ok' | 'not_found' | 'unavailable';

export interface SpawnOptions {
  input?: string;
  timeout: number;
}

export interface SpawnOutput {
  status: number | null;
  stdout: string;
  stderr: string;
  error?: Error;
}

export type SpawnFn = (cmd: string, args: string[], opts: SpawnOptions) => SpawnOutput;

export interface CredentialDeps {
  spawn?: SpawnFn;
  platform?: NodeJS.Platform;
}

export class CredentialStoreError extends Error {
  readonly code: 'CREDENTIAL_STORE_UNAVAILABLE' | 'CREDENTIAL_STORE_INVALID';

  constructor(public readonly result: 'unavailable' | 'invalid') {
    super(
      result === 'invalid'
        ? 'Credential store input is not valid.'
        : 'The system credential store is unavailable.',
    );
    this.code = result === 'invalid' ? 'CREDENTIAL_STORE_INVALID' : 'CREDENTIAL_STORE_UNAVAILABLE';
  }
}

const SERVICE = 'nativ';
const TIMEOUT_MS = 10_000;
const WINDOWS_TIMEOUT_MS = 30_000;
const PROVIDER_RE = /^[a-z0-9._-]{1,64}$/;
const MAC_MAX_LINE = 4000;

// Per-process memo: provider -> value, or null when known absent.
const memo = new Map<string, string | null>();

const WIN_SCRIPT = `
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class NativCred {
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  public struct CRED {
    public uint Flags; public uint Type; public string TargetName; public string Comment;
    public long LastWritten; public uint BlobSize; public IntPtr Blob; public uint Persist;
    public uint AttrCount; public IntPtr Attrs; public string Alias; public string User;
  }
  [DllImport("advapi32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
  public static extern bool CredWriteW(ref CRED c, uint f);
  [DllImport("advapi32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
  public static extern bool CredReadW(string t, uint ty, uint f, out IntPtr c);
  [DllImport("advapi32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
  public static extern bool CredDeleteW(string t, uint ty, uint f);
  [DllImport("advapi32.dll")] public static extern void CredFree(IntPtr c);
}
'@
$text = [Console]::In.ReadToEnd()
$parts = $text.Split([char]10, 3)
$op = $parts[0].Trim()
$target = 'nativ:' + $parts[1].Trim()
$secret = ''
if ($parts.Length -gt 2) { $secret = $parts[2] }
function Fail($code) { if ($code -eq 1168) { 'NOTFOUND' } else { 'UNAVAILABLE ' + $code }; exit 0 }
try {
  if ($op -eq 'set') {
    $bytes = [Text.Encoding]::Unicode.GetBytes($secret)
    $c = New-Object NativCred+CRED
    $c.Type = 1; $c.TargetName = $target; $c.Persist = 2; $c.User = 'nativ'
    $c.BlobSize = $bytes.Length
    $c.Blob = [Runtime.InteropServices.Marshal]::AllocHGlobal($bytes.Length)
    [Runtime.InteropServices.Marshal]::Copy($bytes, 0, $c.Blob, $bytes.Length)
    if ([NativCred]::CredWriteW([ref]$c, 0)) { 'OK' } else { Fail ([Runtime.InteropServices.Marshal]::GetLastWin32Error()) }
  } elseif ($op -eq 'delete') {
    if ([NativCred]::CredDeleteW($target, 1, 0)) { 'OK' } else { Fail ([Runtime.InteropServices.Marshal]::GetLastWin32Error()) }
  } else {
    $p = [IntPtr]::Zero
    if (-not [NativCred]::CredReadW($target, 1, 0, [ref]$p)) { Fail ([Runtime.InteropServices.Marshal]::GetLastWin32Error()) }
    else {
      if ($op -eq 'has') { 'OK' } else {
        $c = [Runtime.InteropServices.Marshal]::PtrToStructure($p, [Type][NativCred+CRED])
        $v = [Runtime.InteropServices.Marshal]::PtrToStringUni($c.Blob, [int]($c.BlobSize / 2))
        'OK'
        $v
      }
      [NativCred]::CredFree($p)
    }
  }
} catch { 'UNAVAILABLE' }
`;

function defaultSpawn(cmd: string, args: string[], opts: SpawnOptions): SpawnOutput {
  const r = runSync(cmd, args, {
    input: opts.input,
    timeout: opts.timeout,
    encoding: 'utf8',
    windowsHide: true,
  });
  return { status: r.status, stdout: r.stdout ?? '', stderr: r.stderr ?? '', error: r.error };
}

interface Reply {
  result: StoreResult;
  value: string;
}

function checkProvider(provider: string): void {
  if (!PROVIDER_RE.test(provider)) throw new CredentialStoreError('invalid');
}

function winRun(op: string, provider: string, secret: string, run: SpawnFn): Reply {
  const encoded = Buffer.from(WIN_SCRIPT, 'utf16le').toString('base64');
  const args = [
    '-NoProfile',
    '-NonInteractive',
    '-ExecutionPolicy',
    'Bypass',
    '-EncodedCommand',
    encoded,
  ];
  const input = `${op}\n${provider}\n${secret}`;
  const out = run('powershell.exe', args, { input, timeout: WINDOWS_TIMEOUT_MS });
  if (out.error) return { result: 'unavailable', value: '' };
  const lines = out.stdout.replace(/\r/g, '').split('\n');
  if (lines[0] === 'OK') return { result: 'ok', value: lines.slice(1).join('\n').replace(/\n$/, '') };
  if (lines[0] === 'NOTFOUND') return { result: 'not_found', value: '' };
  return { result: 'unavailable', value: '' };
}

function macQuote(text: string): string {
  return `"${text.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
}

function macRun(op: string, provider: string, secret: string, run: SpawnFn): Reply {
  const bin = '/usr/bin/security';
  const base = ['-s', SERVICE, '-a', provider];
  const wantsValue = op === 'get';
  let out: SpawnOutput;
  if (op === 'set') {
    const line = `add-generic-password -U -s ${SERVICE} -a ${provider} -w ${macQuote(secret)}\n`;
    if (secret.includes('\n') || line.length > MAC_MAX_LINE) {
      throw new CredentialStoreError('invalid');
    }
    out = run(bin, ['-i'], { input: line, timeout: TIMEOUT_MS });
  } else if (op === 'delete') {
    out = run(bin, ['delete-generic-password', ...base], { timeout: TIMEOUT_MS });
  } else {
    const args = ['find-generic-password', ...base, ...(wantsValue ? ['-w'] : [])];
    out = run(bin, args, { timeout: TIMEOUT_MS });
  }
  if (out.error) return { result: 'unavailable', value: '' };
  const notFound = /could not be found/i.test(out.stdout + out.stderr) || out.status === 44;
  if (notFound) return { result: 'not_found', value: '' };
  if (out.status !== 0) return { result: 'unavailable', value: '' };
  return { result: 'ok', value: wantsValue ? out.stdout.replace(/\n$/, '') : '' };
}

function linuxRun(op: string, provider: string, secret: string, run: SpawnFn): Reply {
  const attrs = ['service', SERVICE, 'account', provider];
  const label = `--label=nativ ${provider} API key`;
  let args = ['lookup', ...attrs];
  let input: string | undefined;
  if (op === 'set') {
    args = ['store', label, ...attrs];
    input = secret;
  }
  if (op === 'delete') args = ['clear', ...attrs];
  const out = run('secret-tool', args, { input, timeout: TIMEOUT_MS });
  if (out.error) return { result: 'unavailable', value: '' };
  if (out.status === 0) return { result: 'ok', value: op === 'get' ? out.stdout : '' };
  const result = out.stderr.trim() === '' ? 'not_found' : 'unavailable';
  return { result, value: '' };
}

function call(op: string, provider: string, secret: string, deps: CredentialDeps): Reply {
  checkProvider(provider);
  const run = deps.spawn ?? defaultSpawn;
  const platform = deps.platform ?? process.platform;
  if (platform === 'win32') return winRun(op, provider, secret, run);
  if (platform === 'darwin') return macRun(op, provider, secret, run);
  return linuxRun(op, provider, secret, run);
}

function mustSucceed(reply: Reply): void {
  if (reply.result === 'unavailable') throw new CredentialStoreError('unavailable');
}

function lookup(provider: string, deps: CredentialDeps): string | null {
  if (memo.has(provider)) return memo.get(provider) ?? null;
  const reply = call('get', provider, '', deps);
  mustSucceed(reply);
  const value = reply.result === 'ok' ? reply.value : null;
  memo.set(provider, value);
  return value;
}

export function saveApiKey(
  provider: string,
  value: string,
  deps: CredentialDeps = {},
): { undo: () => void } {
  checkProvider(provider);
  const previous = lookup(provider, deps);
  memo.delete(provider);
  mustSucceed(call('set', provider, value, deps));
  memo.set(provider, value);
  const undo = (): void => {
    memo.delete(provider);
    if (previous === null) {
      mustSucceed(call('delete', provider, '', deps));
      return;
    }
    mustSucceed(call('set', provider, previous, deps));
  };
  return { undo };
}

// For nativ's own calls only; never hand the value to a child or a log.
export function readApiKey(provider: string, deps: CredentialDeps = {}): string | null {
  checkProvider(provider);
  return lookup(provider, deps);
}

export function hasApiKey(provider: string, deps: CredentialDeps = {}): boolean {
  checkProvider(provider);
  if (memo.has(provider)) return memo.get(provider) !== null;
  const reply = call('has', provider, '', deps);
  mustSucceed(reply);
  return reply.result === 'ok';
}

export function deleteApiKey(provider: string, deps: CredentialDeps = {}): boolean {
  checkProvider(provider);
  memo.delete(provider);
  const reply = call('delete', provider, '', deps);
  mustSucceed(reply);
  if (reply.result === 'ok') memo.set(provider, null);
  return reply.result === 'ok';
}

export function clearCredentialMemo(): void {
  memo.clear();
}
