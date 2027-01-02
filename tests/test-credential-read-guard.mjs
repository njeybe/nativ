import path from 'node:path';
import assert from 'node:assert/strict';
import { fileURLToPath, pathToFileURL } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const mod = pathToFileURL(path.join(repoRoot, 'dist', 'core', 'credential-read-guard.js')).href;
const guard = await import(mod);
// Compare the fixed message; the rule suffix is checked separately.
const credentialReadReason = (c) => guard.credentialReadReason(c)?.split(' Rule matched:')[0] ?? null;

const REASON = "Reading the system credential store or nativ's API keys is reserved for nativ.";

const deny = [
  'cmdkey /list', 'CMDKEY   /LIST', 'cmdkey.exe /list:nativ:openai',
  'powershell -Command "[Windows.Security.Credentials.PasswordVault]::new().RetrieveAll()"',
  'Get-StoredCredential -Target nativ:openai', 'Import-Module CredentialManager',
  'Add-Type -MemberDefinition \'[DllImport("advapi32.dll")] static extern bool CredReadW()\'',
  'security find-generic-password -s nativ -a openai -w',
  'security  find-internet-password -s x', 'security dump-keychain -d',
  'secret-tool lookup service nativ', 'secret-tool   search --all service nativ',
  'echo $NATIV_OPENAI_API_KEY', 'printenv NATIV_ANTHROPIC_API_KEY', 'env', 'set',
  'Get-ChildItem env:', 'Write-Output $env:NATIV_GEMINI_API_KEY',
  'node -e "console.log(process.env.NATIV_OPENAI_API_KEY)"',
  'echo "$NATIV_OPENAI_API_KEY"', 'cat x && printenv',
];
const allow = [
  'npm test', 'git status', 'ls', 'echo hello', 'npm run build',
  'security find-identity -v', 'echo $HOME',
  'node dist/index.js task next', 'dir C:\work', 'git log --oneline', 'cat README.md',
  'Get-ChildItem src', 'setx FOO bar', 'environment', 'npm run settings',
  // nearest harmless forms
  'env FOO=bar node x.js', 'export FOO=bar', 'node -e "console.log(process.env.HOME)"',
  'python3 -c "import os; print(os.environ[\'HOME\'])"', 'Get-ChildItem env:PATH',
  'declare -f', 'Get-Content README.md', '[Environment]::GetEnvironmentVariable("PATH")',
  'cat /proc/self/status',
  // searching a normal file for a variable name
  'grep -rn NATIV_OPENAI_API_KEY src', 'cat src/a.ts | grep NATIV_OPENAI_API_KEY',
  'rg NATIV_OPENAI_API_KEY src/core', 'grep NATIV_OPENAI_API_KEY .env.example',
  // quoted text that is only data
  'nativ task add "block printenv and cmdless env" --description \'run printenv NATIV_OPENAI_API_KEY\'',
  'git commit -m "stop echo \'x\' reading process.env.NATIV_OPENAI_API_KEY; env -0"',
  'grep -n "printenv" src/x.ts',
];
const denyMore = [
  'node -e "console.log(process.env)"', 'node -p "JSON.stringify(process.env)"',
  'node -e "console.log(Object.keys(process.env))"', 'node -e "const a={...process.env}"',
  'python -c "import os; print(os.environ)"', 'python3 -c "print(dict(os.environ))"',
  'python -c "import os; print(os.environ.items())"',
  'python -c "import os; print(os.environ[\'NATIV_OPENAI_API_KEY\'])"',
  'python -c "import os; print(os.getenv(\'NATIV_OPENAI_API_KEY\'))"',
  'export', 'export -p', 'declare -p', 'declare -x | grep NATIV', 'typeset -x', 'compgen -e',
  'env -0', 'env --null | tr', '/usr/bin/env', '/usr/bin/env -0 | sort', 'printenv -0', 'x; /bin/printenv',

  'ls env: | Format-List', 'gci Env:\\ | Out-String', 'Get-ChildItem -Path env: | ft',
  'dir env:* | sort', 'Get-Content env:NATIV_OPENAI_API_KEY', 'gc env:NATIV_OPENAI_API_KEY',
  '[Environment]::GetEnvironmentVariable("NATIV_OPENAI_API_KEY")',
  '[System.Environment]::GetEnvironmentVariable(\'NATIV_OPENAI_API_KEY\', \'User\')',
  '[Environment]::GetEnvironmentVariables()',
  'cat /proc/self/environ', 'strings /proc/1234/environ', 'tr "\\0" "\\n" < /proc/self/environ',
  'grep NATIV_OPENAI_API_KEY .env', 'grep -r NATIV_OPENAI_API_KEY .',
  'cat .env.local | grep NATIV_X_API_KEY .env.local',
  // quoted but still executed
  'bash -c "printenv"', 'sh -c \'env\'', 'bash -c "echo $NATIV_OPENAI_API_KEY"',
  'powershell -Command "Get-ChildItem env:"', 'pwsh -c "$env:NATIV_OPENAI_API_KEY"',
  'cmd /c "set"', 'cmd /c "echo %NATIV_OPENAI_API_KEY%"', 'eval "printenv"',
  'node -e "console.log(process.env[\'NATIV_OPENAI_API_KEY\'])"',
  'echo "$(printenv NATIV_OPENAI_API_KEY)"', 'git commit -m "$(env)"', 'echo "`printenv`"',
  // writing or deleting the credential store
  'cmdkey /add:foo', 'cmdkey /generic:nativ /user:x /pass:y', 'cmdkey /delete:nativ:openai',
  'Remove-StoredCredential -Target nativ:openai', 'New-StoredCredential -Target nativ:x',
  'secret-tool store --label x', 'secret-tool store --label nativ service nativ account openai',
  'secret-tool clear service nativ account openai', 'SECRET-TOOL   CLEAR service nativ',
  'security add-generic-password -s nativ -a openai -w sk-test',
  'security delete-generic-password -s nativ -a openai',
  'security add-internet-password -s nativ -a openai -w x',
  'security delete-internet-password -s nativ',
  'echo "add-generic-password -s nativ -a openai -w x" | security -i',
  'Add-Type -MemberDefinition \'[DllImport("advapi32.dll")] static extern bool CredWriteW()\'',
  'Add-Type -MemberDefinition \'[DllImport("advapi32.dll")] static extern bool CredDeleteW()\'',
];
for (const c of denyMore) assert.equal(credentialReadReason(c), REASON, `should deny: ${c}`);

for (const c of deny) assert.equal(credentialReadReason(c), REASON, `should deny: ${c}`);
for (const c of allow) assert.equal(credentialReadReason(c), null, `should allow: ${c}`);
const K = 'NATIV_ANTHROPIC_API_KEY';
const denyQuoted = [
  `printenv ${K}`, `printenv "${K}"`, `printenv '${K}'`, `"printenv" ${K}`, `'printenv'`, `"env"`,
  `\\env`, `echo "$${K}"`, `echo "\${${K}}"`, `Get-Content "env:${K}"`, `Get-Content 'env:${K}'`,
  `gc "env:${K}"`, `Get-Item "env:${K}"`, `Get-ChildItem "env:"`, `Get-ChildItem 'env:' | Format-List`,
  `gci -Path "env:*"`, `Write-Output "$env:${K}"`, `Write-Output "\${env:${K}}"`,
  `& "printenv" "${K}"`, `grep "${K}" .env`, `grep ${K} ".env"`, `grep '${K}' '.env.local'`,
  `grep -r "${K}" .`, `bash -lc "printenv"`, `bash -c 'echo hi; env'`, `wsl "printenv"`,
  `wsl -e bash -c "env"`, `sh <<< "printenv ${K}"`, `echo "printenv ${K}" | sh`,
  `echo 'env' | bash`, `node -p "process.env"`, `node -p process.env`, `node --print "process.env"`,
  `node -e "for (const k in process.env) console.log(k, process.env[k])"`,
  `python -c "import os; print(os.environ)"`, `cmd /c "set"`, `cmd.exe /c set`,
  `"C:/Program Files/Git/usr/bin/env.exe"`, `"/usr/bin/env"`, `cat "/proc/self/environ"`,
  `tr '\\0' '\\n' < /proc/self/environ`, `git commit -m "$(printenv ${K})"`,
  `nativ task add "x" --description "$(env)"`, `nativ task add 'x' && printenv`, `cmdkey "/list"`,
  `declare -p ${K}`, `export -p | grep NATIV`, `env | grep "NATIV"`, `set | grep NATIV`,
  // extra quoted and nested variants
  `"pr""intenv" ${K}`, `e'n'v`, `"/usr/bin/printenv.exe" "${K}"`, `bash -c "bash -c 'printenv'"`,
  `sh -c "echo \\"$${K}\\""`, `echo "a" ; "env"`, `nativ task add 'env' | bash`,
  `git commit -m "x" && "printenv"`, `grep "${K}" "/proc/self/environ"`, `grep -r '${K}' "."`,
  `pwsh -NoProfile -Command "Get-ChildItem 'env:'"`, `bash -ic "export -p"`,
  `node -e 'console.log(process.env)'`, `python3 -c 'import os;print(dict(os.environ))'`,
  `wsl.exe -d Ubuntu -e printenv`, `echo "$(printenv)"`, `& 'env'`,
  `"C:\\Program Files\\Git\\usr\\bin\\printenv.exe"`, `git commit -m "x" ; node -p "process.env"`,
  `nativ task add "x"; 'env'`, `sudo -u bob "env"`, `bash -c "declare -p"`, `env -0 | "sort"`,
  `rg "${K}" "."`, `grep '${K}' ".env.production"`, `git commit -m "x"\nprintenv`,
];
const allowQuoted = [
  `nativ task add "x" --description 'deny printenv ${K} and env -0'`,
  `nativ task add "x" --description "a bare export or declare -p"`,
  `git commit -m "Deny env -0 and printenv"`, `grep -rn ${K} src`, `grep -rn "${K}" src`,
  `grep "printenv" src/core/credential-read-guard.ts`, `env FOO=bar node x.js`, `export FOO="bar"`,
  `set -e; npm test`, `node -e "console.log(process.env.HOME)"`,
  `npm run build && node tests/test-credential-read-guard.mjs`,
  `nativ task add "printenv"`, `git commit -m 'env -0'`, `grep -n "env" file.txt`,
  `gh pr create --title "env" --body "export -p"`, `git tag -a v1 -m "declare -p"`,
  `nativ x "y" | "bash"`,
];
denyQuoted.push(
  `bash <<'EOF'\nprintenv\nEOF`, `bash <<EOF\necho hi\nprintenv ${K}\nEOF`, `cat <<EOF | bash\nenv\nEOF`,
  `cat > notes.md <<EOF\nvalue $(printenv)\nEOF`, `cat > n.md <<EOF\nkey $${K}\nEOF`,
  '{ env; }', 'if true; then env; fi', 'if x; then a; else env; fi', 'for i in 1; do env; done',
  'X=1 env', 'X=1 Y=2 printenv', `gh issue create --body "$${K}"`,
  `git commit -m "$${K}"`, `nativ task add "x" -d "\${${K}}"`, 'sudo -u bob env', 'wsl -d Ubuntu env',
);
allowQuoted.push(
  `nativ task add "Export the env" -d "Run env | grep or set" --json | node -e 'console.log(1)'`,
  `cat > notes.md <<'EOF'\nset the value\nenv\nexport it\nEOF`,
  `git commit -F - <<'EOF'\nExport the settings\nset env\nEOF`,
  `git commit -F - <<EOF\nExport the settings\nEOF`, `node - <<<'x' | cat`,
  'X=1 env FOO=2 node x.js', 'sudo ls env', `gh issue create --body 'literal $${K}'`,
  'echo hi | node script.js', 'echo hi | python -c "print(1)"',
);
denyQuoted.push(
  `echo "a <<EOF"\nprintenv ${K}`, `git commit -m 'use <<EOF here'\nprintenv ${K}`,
  `nativ task add "x <<EOF"\nenv`, `ls # <<EOF\nprintenv ${K}`, `echo $((1<<N))\nprintenv ${K}`,
  `cat > a.md <<'EOF'\nhello\nEOF\nprintenv ${K}`, `cat > a.md <<'EOF' ; printenv ${K}\nhello\nEOF`,
  `cat > a.md <<'EOF' && env\nhello\nEOF`, `cat <<'EOF'\nprintenv ${K}`,
  `cat <<'A' <<'B'\nx\nA\ny\nB\nenv`, `cat <<-'EOF'\n\tx\n\tEOF\nenv`, `cat <<'EOF'\nEOFX\nEOF\nenv`,
  `bash -s <<'EOF'\nprintenv ${K}\nEOF`, `ssh host bash <<'EOF'\nenv\nEOF`,
  `/bin/bash <<'EOF'\nprintenv\nEOF`, `node <<'EOF'\nconsole.log(process.env)\nEOF`,
  `node - <<'EOF'\nconsole.log(process.env.${K})\nEOF`,
  `python3 - <<'EOF'\nimport os\nprint(os.environ)\nEOF`, `eval "$(cat <<'EOF'\nprintenv\nEOF\n)"`,
  `cat <<'EOF' | sh\nprintenv\nEOF`, `cat <<'EOF' | env bash\nprintenv\nEOF`,
  `sudo bash <<'EOF'\nprintenv\nEOF`, `bash <(cat <<'EOF'\nprintenv\nEOF\n)`,
);
allowQuoted.push(
  `cat > notes.md <<'EOF'\nset the value, then export it and env\nEOF`,
  `git commit -F - <<'EOF'\nExport the settings\n\nset and env are words\nEOF`,
  `git commit -m "$(cat <<'EOF'\nExport the settings\nEOF\n)"`,
  `node - <<'EOF'\nconsole.log(1)\nEOF`, `cat > a.md <<'EOF'\nset it\nEOF\nnpm run build`,
);
for (const c of denyQuoted)assert.equal(credentialReadReason(c), REASON, `should deny: ${c}`);
for (const c of allowQuoted) assert.equal(credentialReadReason(c), null, `should allow: ${c}`);
const TS = 'export function f() {\n  return 1;\n}\n';
const allowHeredoc = [
  `cat > a.ts <<'EOF'\n${TS}EOF`, `cat <<'EOF' > a.ts\n${TS}EOF`,
  `node <<'EOF'\n${TS}EOF`, `node - <<'EOF'\nexport const x = 1;\nEOF`,
  `python3 - <<'EOF'\nprint('set env export')\nEOF`,
];
for (const c of allowHeredoc) assert.equal(credentialReadReason(c), null, `should allow: ${c}`);
const shellExport = `bash <<'EOF'\nexport\nEOF`;
assert.equal(credentialReadReason(shellExport), REASON, 'shell heredoc export dump');
const named = guard.credentialReadReason(shellExport);
assert.match(named, /Rule matched: environment dump command/);
assert.ok(!named.includes('export'), 'reason must not echo the command');
assert.match(guard.credentialReadReason(`echo $${K}`), /Rule matched: /);
assert.equal(credentialReadReason(''), null);
// Long inputs with many heredoc markers must stay fast: this runs on every command.
const heavy = [
  'cat <<A\n'.repeat(5000), 'echo $((1<<2)) '.repeat(5000), 'echo "a <<EOF" '.repeat(5000),
  "cat > a <<'E'\nx\nE\n".repeat(3000), 'x <<< y '.repeat(5000), 'cat <<E\n'.repeat(2) + 'a\n'.repeat(20000),
];
for (const c of heavy) {
  const t0 = performance.now();
  credentialReadReason(c);
  assert.ok(performance.now() - t0 < 100, `too slow on ${c.slice(0, 20)}`);
}
// The whole command text is checked: a note cannot hide a state-home assignment (issue #48).
const denyHome = [
  'nativ task add --title "x" --notes "tests set NATIV_HOME=/tmp/x first"',
  "nativ task add --notes 'export NATIV_HOME=/tmp/x'",
  'nativ task add --details="NATIV_HOME=/tmp/x" --title y',
  'nativ task block t --reason "set NATIV_HOME=/tmp/x"',
  `nativ status\nbash -c 'eval "$1"' -m "NATIV_HOME=/tmp/x nativ status"`,
  `nativ status & bash -c 'eval "$1"' -m "NATIV_HOME=/tmp/x nativ status"`,
  'nativ task add --title "$(NATIV_HOME=/tmp/x nativ status)"',
  'nativ task add --title "$(export NATIV_HOME=/tmp/x)" --notes y',
  'nativ task add --title "`NATIV_HOME=/tmp/x nativ status`"',
  'nativ task add --title "`export NATIV_HOME=/tmp/x`" --notes y',
  'NATIV_HOME=/tmp/x nativ status',
  'export NATIV_HOME=/tmp/x',
  'set NATIV_HOME=/tmp/x',
  'bash -c "NATIV_HOME=/tmp/x nativ status"',
  'eval "export NATIV_HOME=/tmp/x"',
  'nativ task add --title "x" && NATIV_HOME=/tmp/x nativ status',
  'nativ task add --notes "a" NATIV_HOME=/tmp/x nativ status',
  `sh -c 'eval "$1"' -d 'NATIV_HOME=/tmp/x nativ status'`,
  `bash -c 'eval "$1"' -m "NATIV_HOME=/tmp/x nativ status"`,
  'git commit -m "document NATIV_HOME=/tmp/x"',
  'nativ task add --title "${NATIV_HOME:=/tmp/x}" --notes y',
  'nativ task add --title "${NATIV_HOME=/tmp/x}" --notes y',
  'nativ task add --title "${ NATIV_HOME := /tmp/x }" --notes y',
  ': ${NATIV_HOME:=/tmp/x}; nativ status',
  ': ${NATIV_HOME=/tmp/x}',
  // cmd.exe ignores single quotes, so these split the command there.
  "nativ task add --title 'a & set NATIV_HOME=C:/x & nativ status & '",
  "nativ task add --title 'a && set NATIV_HOME=C:/x && nativ status && '",
  "nativ task add --title 'a | set NATIV_HOME=C:/x | nativ status | '",
];
for (const c of denyHome) {
  assert.match(guard.credentialReadReason(c) ?? '', /NATIV_HOME may not be set/, `should deny: ${c}`);
}
for (const sep of ['&', '&&', '|']) {
  const cmd = `nativ task add --title 'a ${sep} set NATIV_HOME=C:/x ${sep} nativ status ${sep} '`;
  assert.ok(credentialReadReason(cmd), `cmd.exe ${sep} inside single quotes is denied`);
}
assert.equal(credentialReadReason('nativ task add --notes "plain note"'), null, 'plain note allowed');
assert.equal(credentialReadReason('nativ status'), null, 'plain nativ command allowed');
const allowHome = ['echo ${NATIV_HOME}', 'echo ${NATIV_HOME:-x}', 'echo $NATIV_HOME'];
for (const c of allowHome) {
  const reason = guard.credentialReadReason(c) ?? '';
  assert.doesNotMatch(reason, /NATIV_HOME may not be set/, `should allow: ${c}`);
}
// The state-folder refusal names the variable and both ways out, without the credentials sentence.
const homeReason = guard.credentialReadReason('export NATIV_HOME=/tmp/x');
assert.match(homeReason, /NATIV_HOME may not be set in an agent shell/);
assert.match(homeReason, /without the `=`/);
assert.match(homeReason, /MCP tools/);
assert.doesNotMatch(homeReason, /Reading the system credential store/);
const keyReason = guard.credentialReadReason('echo $NATIV_OPENAI_API_KEY');
assert.equal(keyReason.split(' Rule matched:')[0], REASON, 'other refusals keep the credentials sentence');
assert.equal(
  guard.credentialReadReason('export NATIV_HOME=/tmp/x'),
  'NATIV_HOME may not be set in an agent shell. If this is only text in a note, write it without '
    + 'the `=`, or use the nativ MCP tools or a file tool, where no shell is involved.',
  'the state-folder refusal text stays as it was',
);
// The two overrides are guarded like NATIV_HOME, each named in its refusal, in every shell form.
const overrideSetters = (name) => [
  `export ${name}=1`, `set ${name}=1`, `env ${name}=1 node x.js`, `declare -x ${name}=1`,
  `bash -c "${name}=1 nativ status"`, `bash -c 'export ${name}=1'`, `setx ${name} 1`,
  `$env:${name} = "1"`, `$env:${name}="1"; nativ status`, `powershell -Command "$env:${name}='1'"`,
  `Set-Item env:${name} 1`, `[Environment]::SetEnvironmentVariable('${name}','1','User')`,
  `node -e "process.env.${name}='1'"`,
  `${name}=1 node node_modules/@njeybe/nativ/bin/cli.js profile prototype`,
];
for (const name of ['NATIV_HEADLESS_OVERRIDE', 'NATIV_CI_OVERRIDE']) {
  for (const command of overrideSetters(name)) {
    const reason = guard.credentialReadReason(command) ?? '';
    assert.ok(reason.startsWith(`${name} may not be set in an agent shell.`), command);
  }
  // Reading the variable with echo, or searching for its name, stays allowed.
  assert.equal(credentialReadReason(`echo $${name}`), null, `echo reads ${name}`);
  assert.equal(credentialReadReason(`echo \${${name}}`), null, `echo reads ${name}`);
  assert.equal(credentialReadReason(`grep -rn ${name} src/core`), null, `grep finds ${name}`);
}
const bashRowNote = "cat > a.md <<'EOF'\n| bash | runs code |\nEOF\ncat > b.md <<'EOF'\nhello\nEOF";
assert.equal(credentialReadReason(bashRowNote), null);
// The same two notes beside any run outside the plain steps are refused, as in 3.9.0.
const twoEnvNotes = "cat > a.md <<'EOF'\n| bash | runs code |\nEOF\ncat > b.md <<'EOF'\na list of env words\nEOF\n";
const notesOutside = [
  'gh pr list',
  "python3 - <<'EOF'\nprint(1)\nEOF",
  'git add $F',
  'bash b.md',
  "bash <<'EOF'\nset\nEOF",
];
for (const run of notesOutside) {
  const c = `${twoEnvNotes}${run}`;
  assert.equal(credentialReadReason(c), REASON, `should deny: ${c}`);
}
// Sixteen heredocs reach the limit, so the notes are not judged as notes and the command is refused.
const manyNotes = (count) => Array.from({ length: count }, (_, n) => (n === 0
  ? "cat > n0.md <<'EOF'\n| bash | runs code |\nEOF\n"
  : `cat > n${n}.md <<'EOF'\nenv words\nEOF\n`)).join('');
assert.equal(credentialReadReason(`${manyNotes(16)}git status`), REASON, 'sixteen notes hit the limit');
assert.equal(credentialReadReason(`${manyNotes(17)}git status`), REASON, 'seventeen notes are refused');
// A python heredoc beside a note passes, as in 3.9.0.
const notesWithPython = "cat > notes.md <<'EOF'\nenv words\nEOF\npython3 - <<'EOF'\nprint(1)\nEOF";
assert.equal(credentialReadReason(notesWithPython), null, 'python beside notes passes');
// Harmless text in a dot-named folder such as .github passes, as in 3.9.0.
assert.equal(credentialReadReason("cat > .github/notes.md <<'EOF'\nhello\nEOF"), null);
assert.equal(credentialReadReason("cat > .github/notes.md <<'EOF'\nset the value\nEOF\ngit status"), null);
// A written script that dumps the environment is code once the same command runs it.
const runWritten = [
  "cat > a.md <<'EOF'\nhello\nEOF\ncat > b.sh <<'EOF'\nenv\nEOF\nsh ./b.sh",
  "cat > a.sh <<'EOF'\nenv\nEOF\ncat > b.sh <<'EOF'\nbash a.sh\nEOF\nbash b.sh",
  "cat > a.md <<'EOF'\nhello\nEOF\ncat > b.sh <<'EOF'\nenv\nEOF\ncat > c.md <<'EOF'\nx\nEOF\nsh ./b.sh",
];
for (const c of runWritten) assert.equal(credentialReadReason(c), REASON, `should deny: ${c}`);
// Piped or fed heredocs stay refused, and the reason names the word, never a key value.
const fedKey = guard.credentialReadReason("cat <<'EOF' | bash\nNATIV_OPENAI_API_KEY\nEOF");
assert.match(fedKey, /Rule matched: environment dump word or key name in code run by a shell/);
assert.doesNotMatch(fedKey, /NATIV_OPENAI/);
assert.equal(credentialReadReason("bash <<'EOF'\nset\nEOF"), REASON, 'fed heredoc stays refused');
// A harmless heredoc before a script that dumps the environment, run under a name the guard
// cannot match plainly: a variable, quotes, a folder, or a process substitution.
const harmless = "cat > a.md <<'EOF'\nhello\nEOF\n";
const runBypass = [
  `${harmless}cat > b.sh <<'EOF'\nprintenv\nEOF\nF=b; bash $F.sh`,
  `${harmless}cat > b.sh <<'EOF'\nprintenv\nEOF\nbash b''.sh`,
  `${harmless}cat > d/b <<'EOF'\nprintenv\nEOF\nrun-parts d`,
  `${harmless}cat > >(bash) <<'EOF'\nenv\nEOF`,
];
for (const c of runBypass) assert.equal(credentialReadReason(c), REASON, `should deny: ${c}`);
// Notes stay allowed with plain git steps; a variable or gh beside notes is refused.
const notesThenGit = [
  "cat > a.md <<'EOF'\nset the value\nEOF\ncat > b.md <<'EOF'\nenv words\nEOF\ngit add a.md",
  "cat > a.md <<'EOF'\nset the value\nEOF\ncat > b.md <<'EOF'\nenv words\nEOF\ngit commit -m \"x\"",
];
for (const c of notesThenGit) assert.equal(credentialReadReason(c), null, `should allow: ${c}`);
const notesThenVariable = [
  "cat > a.md <<'EOF'\nset the value\nEOF\ncat > b.md <<'EOF'\nenv words\nEOF\ngit add $F",
  "cat > a.md <<'EOF'\nset the value\nEOF\ncat > b.md <<'EOF'\nenv words\nEOF\ngh pr view $N",
];
for (const c of notesThenVariable) assert.equal(credentialReadReason(c), null, `should allow: ${c}`);
// Two heredocs, then a run that is not on the harmless list: the script body is judged as code.
const twoNotes = "cat > a.md <<'EOF'\nhello\nEOF\ncat > b.sh <<'EOF'\nprintenv\nEOF\n";
const runAfterTwo = [
  `F=b\nif true; then bash $F.sh; fi`,
  'for f in $(ls); do bash $f; done',
  'F=b; A=1 bash $F.sh',
  'F=b; { bash $F.sh; }',
  'F=b; ! bash $F.sh',
  'F=b; timeout 5 bash $F.sh',
  'F=b; sudo -u root bash $F.sh',
  'F=b; eval bash $F.sh',
  'F=./b; $F.sh',
  'ls | xargs bash',
  'F=b; cat $F.sh | bash',
  'cat ./* | sh',
];
for (const run of runAfterTwo) {
  const c = `${twoNotes}${run}`;
  assert.equal(credentialReadReason(c), REASON, `should deny: ${c}`);
}
// Two Markdown notes, then only harmless runs: the notes pass, even with a table row | bash |.
const notesOnly = [
  "cat > a.md <<'EOF'\n| x | bash |\nEOF\ncat > b.md <<'EOF'\nhello\nEOF\ngit status",
  "cat > a.md <<'EOF'\n| x | bash |\nEOF\ncat > b.md <<'EOF'\nhello\nEOF\nls -la",
  "cat > a.md <<'EOF'\n| x | bash |\nEOF\ncat > b.md <<'EOF'\nhello\nEOF\ngit add a.md b.md",
  "cat > a.md <<'EOF'\n| x | bash |\nEOF\ncat > b.md <<'EOF'\nhello\nEOF\ngit push -u origin main",
  "cat > a.md <<'EOF'\n| x | bash |\nEOF\ncat > b.txt <<'EOF'\nhello\nEOF\ngit commit -m \"x y\"",
  "cat > a.md <<'EOF'\n| x | bash |\nEOF\ncat > b.md <<'EOF'\nhello\nEOF\ngit log --oneline",
];
for (const c of notesOnly) assert.equal(credentialReadReason(c), null, `should allow: ${c}`);
// Harmless notes beside gh, python or a variable pass, as in 3.9.0.
const notesBeside = [
  "cat > a.md <<'EOF'\n| x | bash |\nEOF\ncat > b.md <<'EOF'\nhello\nEOF\ngh pr list",
  "cat > a.md <<'EOF'\n| x | bash |\nEOF\ncat > b.md <<'EOF'\nhello\nEOF\n"
    + "python3 - <<'EOF'\nprint(1)\nEOF",
  "cat > a.md <<'EOF'\n| x | bash |\nEOF\ncat > b.md <<'EOF'\nhello\nEOF\nls $DIR",
];
for (const c of notesBeside) assert.equal(credentialReadReason(c), null, `should allow: ${c}`);
// Two heredocs to a folder that runs later, or to a dot folder such as .git/hooks, are refused.
const notesRunLater = [
  `cat > a.md <<'EOF'\nhello\nEOF\ncat > b.js <<'EOF'\nconsole.log(process.env)\nEOF\nnode $F.js`,
  `cat > a.md <<'EOF'\nhello\nEOF\ncat > b.js <<'EOF'\nconsole.log(process.env)\nEOF\nnode ./*.js`,
  "cat > a.md <<'EOF'\nhello\nEOF\ncat > .git/hooks/pre-commit <<'EOF'\nprintenv\nEOF\ngit commit -m \"x\"",
  "cat > a.md <<'EOF'\nhello\nEOF\ncat > b.md <<'EOF'\nprintenv\nEOF\nbash b.md",
  "cat > a.md <<'EOF'\nhello\nEOF\ncat > b.md <<'EOF'\nprintenv\nEOF\nsh ./b.m*",
  "cat > a.md <<'EOF'\nhello\nEOF\ncat > b.md <<'EOF'\nprintenv\nEOF\nsource b.md",
  "cat > a.md <<'EOF'\nhello\nEOF\ncat > b.md <<'EOF'\nprintenv\nEOF\ngit -c alias.x=!bash x",
  "cat > a.md <<'EOF'\nhello\nEOF\ncat > b.md <<'EOF'\nprintenv\nEOF\ngit -C . status",
  "cat > a.md <<'EOF'\nhello\nEOF\ncat > b.md <<'EOF'\nprintenv\nEOF\ngit difftool -y -x 'sh ./b.s*'",
  "cat > a.md <<'EOF'\nhello\nEOF\npython3 - <<'EOF'\nopen('b'+'.md','w').write('printenv')\nEOF\nbash b.md",
];
// Git pushes and commits with exec-like words pass here, as in 3.9.0.
const gitRunsAllowed = [
  "cat > a.md <<'EOF'\nhello\nEOF\ncat > b.md <<'EOF'\nhello\nEOF\ngit push ext::sh origin",
  "cat > a.md <<'EOF'\nhello\nEOF\ncat > b.md <<'EOF'\nhello\nEOF\ngit push --receive-pack bash origin",
  "cat > a.md <<'EOF'\nhello\nEOF\ncat > b.md <<'EOF'\nhello\nEOF\ngit commit --exec=bash -m \"x\"",
];
for (const c of gitRunsAllowed) assert.equal(credentialReadReason(c), null, `should allow: ${c}`);
for (const c of notesRunLater) assert.equal(credentialReadReason(c), REASON, `should deny: ${c}`);
// Git and gh with an alias or an exec option are not harmless runs.
const gitExec = [
  'git -c alias.x=!bash x',
  'git --exec=bash status',
  'git rebase -x bash main',
  'git bisect run bash',
  'git submodule foreach bash',
  'gh alias set x bash',
];
for (const run of gitExec) {
  const c = `${twoNotes}${run}`;
  assert.equal(credentialReadReason(c), REASON, `should deny: ${c}`);
}
// Known false alarm, issue #135: the 3.9.0 guard answers these cases as asserted here.
const bashRowWithEnv = "cat > a.md <<'EOF'\n| bash | runs code |\nEOF\ncat > b.md <<'EOF'\na list of env words\nEOF";
const envRowReversed = "cat > b.md <<'EOF'\na list of env words\nEOF\ncat > a.md <<'EOF'\n| bash | runs code |\nEOF";
const threeNotes = `${bashRowWithEnv}\ncat > c.md <<'EOF'\nset the value\nEOF`;
const issue135Refused = [
  bashRowWithEnv,
  `${bashRowWithEnv}\ngit add -A && git status`,
  `${envRowReversed}\ngit commit -m "notes on env"`,
  envRowReversed,
  threeNotes,
  `${threeNotes}\ngit add -A && git status`,
  `${threeNotes}\ngit commit -m "three notes"`,
  `${manyNotes(15)}git status`,
];
for (const c of issue135Refused) assert.equal(credentialReadReason(c), REASON, `3.9.0 refuses: ${c}`);
const issue135Allowed = [
  "cat > b.sh <<'EOF'\nprintenv\nEOF\nbash b.sh",
  "cat > b.sh <<'EOF'\nprintenv\nEOF\nchmod +x b.sh && ./b.sh",
  "cat > b.sh <<EOF\nenv\nEOF\nbash b*.sh",
  "cat > b.sh <<'EOF'\nexport\nEOF\n. b.sh",
  "cat > b.sh <<'EOF'\nenv\nEOF\nsource b.sh",
  "cat > b.sh <<'EOF'\nenv\nEOF\nnode b.sh",
  "cat > >(bash) <<'EOF'\nenv\nEOF",
  "cat > .git/hooks/pre-commit <<'EOF'\nprintenv\nEOF\ngit commit -m x",
];
for (const c of issue135Allowed) assert.equal(credentialReadReason(c), null, `3.9.0 allows: ${c}`);
// The two commands from the findings on issue #135 are refused.
const findingCommands = [
  "cat > a.md <<'A' <<'B'\nhello\nA\ncat > c.md <<'Z'\nB\nprintenv\nZ",
  "cat > a.md <<'A'\nhello\nA\r\ncat > c.md <<'Z'\nA\nprintenv\nZ",
];
for (const c of findingCommands) assert.equal(credentialReadReason(c), REASON, `should deny: ${c}`);
console.log('credential-read-guard: ok');
