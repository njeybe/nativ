import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { fileURLToPath, pathToFileURL } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const hook = await import(pathToFileURL(path.join(repoRoot, 'dist', 'core', 'enforcement.js')).href);
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'nativ-shell-escape-'));

try {
  fs.mkdirSync(path.join(root, '.ai'), { recursive: true });
  fs.mkdirSync(path.join(root, '.nativ'), { recursive: true });
  const tasks = [{ id: 't1', status: 'in_progress', targetFiles: ['src/a.ts'] }];
  fs.writeFileSync(path.join(root, '.ai', 'master_plan.json'), JSON.stringify({ milestones: [{ tasks }] }));
  const wt = path.join(root, '.worktrees', 'task-t1');
  fs.mkdirSync(path.join(wt, 'src'), { recursive: true });

  const run = (command, cwd, agent = 'worker') =>
    hook.evaluateHookPayload({
      tool_name: 'Bash',
      ...(agent ? { agent_type: agent } : {}),
      cwd,
      tool_input: { command },
    });
  const denied = (command, cwd = root) => {
    const out = run(command, cwd);
    assert.equal(out.result?.rule, 'worktree_escape', command);
    assert.equal(out.output.hookSpecificOutput.permissionDecision, 'deny');
    return out.result.reason;
  };
  const allowed = (command, cwd = root, agent = 'worker') =>
    assert.equal(run(command, cwd, agent).output, null, command);

  const reason = denied('python3 edit.py');
  assert.ok(reason.includes(`cd ${wt}`), 'reason names the cd to use');
  denied('sed -i s/a/b/ src/a.ts');
  denied('cd .. && python3 x.py', wt);
  denied(`cd ${root} && python3 x.py`, wt);
  denied('cat a.txt && python3 x.py');
  denied(`cd ${wt} && cd ${root} && python3 x.py`);
  denied(`cd ${wt} && cd .. && python3 x.py`);
  denied(`pushd ${root} && python3 x.py`, wt);
  denied(`git -C ${root} add x`);
  denied(`cd ${wt} && git -C ${root} add x`);
  denied(`(cd ${root} && python3 x.py)`, wt);
  denied(`(cd ${root} && python3 x.py)`);
  denied(`{ cd ${root}; python3 x.py; }`, wt);
  denied(`(cd ${wt}) && python3 x.py`);
  denied(`(cd ${wt} && ls); python3 x.py`);
  denied('cat a.txt > out.txt');
  denied('find . -name x -delete');
  denied('git commit -am x');
  denied('git diff --output=/x');
  denied('git log --output /x');
  denied('git show --output-indicator-new=x --output=/x');
  denied('find . -fls /x');
  denied('find . -fprint /x');
  denied('find . -fprint0 /x');
  denied('find . -fprintf /x %p');
  denied('find . -ok rm {} ;');
  denied('find . -okdir rm {} ;');
  denied('rg --pre cat foo');
  denied('rg --pre=cat foo');
  denied('rg --pre-glob *.x foo');
  denied('cat README.md & python3 x.py');
  denied('cd ~ && python3 x.py', wt);
  denied('cd ~/x && python3 x.py', wt);
  denied('cd && python3 x.py', wt);
  denied('cd - && python3 x.py', wt);
  denied('cd $HOME && python3 x.py', wt);
  denied('cd -P ~ && python3 x.py', wt);
  denied('cd -- ~ && python3 x.py', wt);
  denied('cd ~root && python3 x.py', wt);
  denied(`cd ${wt} && popd && python3 x.py`);

  allowed('python3 edit.py', wt);
  allowed(`cd ${wt} && npm test 2>&1 | tail -5`);
  allowed(`cd ${wt} && npm test &> out.log`);
  allowed(`cd ${wt} && cat a.txt & python3 x.py`);
  allowed(`cd ${wt} && python3 edit.py`);
  allowed(`cd ${wt} && cd src && python3 x.py`);
  allowed(`cd ${wt}/src && python3 x.py`);
  allowed(`cd ${wt} && python3 x.py`);
  allowed(`(cd ${wt} && npm test)`);
  allowed(`{ cd ${wt}; npm test; }`);
  allowed(`(cd ${wt} && python3 x.py) && (cd ${wt} && npm test)`);
  allowed(`git -C ${wt} add x`);
  allowed(`git -C ${root} status`);
  allowed('nativ task complete t1');
  allowed('cd /tmp && nativ status');
  allowed('cat src/a.ts | grep x | wc -l');
  allowed('ls; git status');
  allowed('git diff && rg foo src');
  allowed('find . -name "*.ts"');
  allowed('find . -name x');
  allowed('rg foo');
  allowed('python3 edit.py', root, null);
  allowed('python3 edit.py', root, 'architect');

  // An unreadable plan keeps the agent confined to the worktree its cwd is in.
  const planFile = path.join(root, '.ai', 'master_plan.json');
  const planText = fs.readFileSync(planFile, 'utf8');
  fs.rmSync(planFile);
  denied(`cd ${root} && python3 edit.py`, wt);
  allowed(`cd ${root} && cat a.txt`, wt);
  fs.writeFileSync(planFile, planText);

  const doneTasks = [...tasks, { id: 't2', status: 'completed', targetFiles: [] }];
  fs.writeFileSync(path.join(root, '.ai', 'master_plan.json'), JSON.stringify({ milestones: [{ tasks: doneTasks }] }));
  const doneWt = path.join(root, '.worktrees', 'task-t2');
  fs.mkdirSync(doneWt, { recursive: true });
  const closedReason = denied(`cd ${doneWt} && python3 edit.py`);
  assert.ok(closedReason.includes('t2') && closedReason.includes('completed'), 'names task and status');
  assert.ok(closedReason.includes('new or reopened task'), 'says a follow-up needs a new task');
  assert.ok(!closedReason.includes(wt), 'never names another task worktree');
  assert.ok(!closedReason.includes('t1'), 'never names another task');
  assert.ok(denied('python3 edit.py').includes(`cd ${wt}`), 'other folders keep the usual message');

  const fromDone = denied('python3 edit.py', doneWt);
  assert.ok(fromDone.includes('this command would run in the worktree of t2'), 'inside keeps command sentence');
  assert.ok(fromDone.includes('new or reopened task'), 'closed own worktree');
  allowed('cat a.txt', doneWt);
  for (const command of [`cd ${root} && python3 edit.py`, `cd ${wt} && python3 edit.py`]) {
    const why = denied(command, doneWt);
    assert.ok(why.includes('this agent works in the worktree of t2'), `agent sentence: ${command}`);
    assert.ok(!why.includes('this command would run'), `no command sentence: ${command}`);
    assert.ok(why.includes('t2') && why.includes('new or reopened task'), command);
    assert.ok(!why.includes('t1') && !why.includes(wt), 'names no other task or worktree');
  }
  allowed(`cd ${root} && cat a.txt`, doneWt);

  // A worker's environment names its task: a closed task owns no worktree anywhere.
  const savedEnv = { id: process.env.NATIV_TASK_ID, wt: process.env.NATIV_WORKTREE };
  const restoreEnv = () => {
    for (const [key, value] of [['NATIV_TASK_ID', savedEnv.id], ['NATIV_WORKTREE', savedEnv.wt]]) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  };
  try {
    process.env.NATIV_TASK_ID = 't2';
    process.env.NATIV_WORKTREE = doneWt;
    for (const cwd of [doneWt, root]) {
      const why = denied('python3 edit.py', cwd);
      assert.ok(why.includes('t2') && why.includes('new or reopened task'), `env closed: ${cwd}`);
      assert.ok(!why.includes('t1') && !why.includes('Start it with') && !why.includes('cd '), why);
    }
    allowed('cat a.txt', root);
    process.env.NATIV_TASK_ID = 't1';
    process.env.NATIV_WORKTREE = wt;
    allowed('python3 edit.py', wt);
    assert.ok(denied('python3 edit.py', root).includes(`cd ${wt}`), 'in progress keeps usual message');
    fs.writeFileSync(path.join(root, '.ai', 'master_plan.json'), '{ not json');
    allowed('python3 edit.py', wt);
    denied('python3 edit.py', root);
  } finally {
    restoreEnv();
  }

  fs.rmSync(path.join(root, '.worktrees'), { recursive: true });
  allowed('python3 edit.py');
  console.log('worktree shell escape: ok');
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}
