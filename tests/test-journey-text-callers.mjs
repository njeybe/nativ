// The gate, the runner and verify pass the task id, so a failed journey prints its Screenshot line.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');

const callers = {
  'src/app/task-gate.ts': { pattern: /resultAcceptanceText\(vResult, taskId\)/g, count: 2 },
  'src/runner/run-lifecycle.ts': {
    pattern: /resultAcceptanceText\(result, run\.record\.taskId\)/g,
    count: 2,
  },
  'src/commands/verify.ts': { pattern: /resultAcceptanceText\(result, taskId\)/g, count: 1 },
};
const bare = /resultAcceptanceText\((?:vResult|result)\)/;

for (const [file, { pattern, count }] of Object.entries(callers)) {
  const source = read(file);
  assert.equal((source.match(pattern) ?? []).length, count, `${file} passes the task id`);
  assert.ok(!bare.test(source), `${file} has no call without a task id`);
}
console.log('journey text callers ok');
