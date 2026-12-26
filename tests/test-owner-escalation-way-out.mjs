// An owner-held escalation names a command that works: triage by id, or the owner's release.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { escalationNeedsOwner } from '../dist/core/review/hard-rules.js';
import { settleEscalation } from '../dist/core/architect-edits.js';
import { ownerHeld } from '../dist/core/plan-edit.js';
import { skippedEscalations } from '../dist/runner/triage-run.js';
import { triageBlocker } from '../dist/runner/triage-store.js';

const task = (id) => ({
  id, title: id, description: '', assignedSubagent: 'backend', dependencies: [], targetFiles: ['a.ts'],
  status: 'blocked', verificationCommand: 'true',
});
function setup(escalations) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'nativ-way-out-'));
  fs.mkdirSync(path.join(root, '.ai'));
  fs.writeFileSync(path.join(root, '.ai', 'master_plan.json'), JSON.stringify({
    version: '1.0.0', projectName: 'd', lastUpdated: 'x', overallStatus: 'in_progress', activeMilestoneId: 'm1',
    milestones: [{ id: 'm1', name: 'M', status: 'in_progress', tasks: [task('t1')] }],
  }));
  fs.writeFileSync(path.join(root, '.ai', 'escalation.json'), JSON.stringify({
    version: '1', projectName: 'd', lastUpdated: 'x', escalations,
  }));
  return root;
}
const base = { taskId: 't1', type: 'schema_flaw', summary: 's', status: 'pending_review', stage: 'pm' };
const ownerHeldPm = { ...base, id: 'esc-1', classification: 'REQUIRE_HUMAN_DECISION' };
const ordinaryPm = { ...base, id: 'esc-2', details: 'a plan note' };
const settle = (root, escalationId, extra = {}) => settleEscalation(root, {
  escalationId, notes: 'settled', ...extra,
});
const saved = { ...process.env };

try {
  delete process.env.NATIV_RUN_ID;
  process.env.NATIV_AGENT_ID = 'me';

  // Triage: an owner-held pm-stage escalation is accepted by id; an ordinary one is refused.
  const root = setup([ownerHeldPm, ordinaryPm]);
  assert.equal(triageBlocker(root, 'esc-1'), null);
  assert.match(triageBlocker(root, 'esc-2'), /stage pm/);

  // The --all report names the owner's command for the held one.
  const skipped = skippedEscalations(root);
  const forOwner = skipped.find((s) => s.escalationId === 'esc-1');
  assert.match(forOwner.reason, /for the owner/);
  assert.match(forOwner.reason, /nativ triage esc-1/);
  assert.match(skipped.find((s) => s.escalationId === 'esc-2').reason, /PM settles it first/);

  // Settle: refused with and without release, and each refusal names the owner's command.
  for (const extra of [{}, { release: true }]) {
    const refused = settle(root, 'esc-1', extra);
    assert.equal(refused.ok, false);
    assert.match(refused.message, /nativ triage esc-1/);
  }
  assert.equal(fs.readFileSync(path.join(root, '.ai', 'escalation.json'), 'utf8').includes('"resolved"'), false);
  assert.equal(settle(root, 'esc-1', { to: 'architect' }).ok, true);

  // An ordinary pm-stage escalation still settles for the project manager.
  assert.equal(settle(setup([ordinaryPm]), 'esc-2').ok, true);

  // A missing credential is the owner's too: settle refuses it with the triage command, even to the architect.
  const credentialRoot = setup([{ ...base, id: 'esc-3', type: 'missing_credential' }]);
  for (const extra of [{}, { to: 'architect' }]) {
    const refusedCredential = settle(credentialRoot, 'esc-3', extra);
    assert.equal(refusedCredential.ok, false);
    assert.match(refusedCredential.message, /nativ triage esc-3/);
  }
  assert.equal(triageBlocker(credentialRoot, 'esc-3'), null);

  // The plan hold names the escalation id and the owner's two ways out.
  const held = ownerHeld('t1', 'esc-1');
  assert.match(held, /only the owner can decide/);
  assert.match(held, /nativ triage esc-1/);
  assert.match(held, /--release/);
  assert.match(ownerHeld('t1'), /nativ triage <escalation id>/);

  // Word list: database changes are held, source-file deletions are not.
  const dbSentences = [
    'Drop the users table before the rerun.',
    'The old column was dropped from the orders table.',
    'We are dropping the legacy index on sessions.',
    'Delete from the audit rows before the migration.',
    'The script deletes the stale records in the database.',
    'Removing the constraint breaks the schema.',
    'They removed every row from the invoices table.',
    'Truncate the logs.',
    'This change is destructive to the schema.',
    'Mark it [DROPPED] in the plan.',
    'Remove the column named email.',
    'Deleting the migrations folder loses history.',
    'DROP TABLE users',
    'A schema is deleted when the project is reset.',
    'The table was removed in the last run.',
    'Delete the stale comment. Drop the users table.',
    'DROP\nTABLE users',
    'we must delete\nthe email column',
    'delete e.g. the email column',
    'Truncates the cache.',
    'The job truncated the export.',
    'truncating logs',
    'Delete `users` table',
    'drop public.users table',
    'drop index idx_a',
    'remove indices',
    'Remove the field from the form.',
    'Delete the old collections.',
    'Delete the customer data before the run.',
    'delete production data',
    'Keep the live data safe, then delete user data.',
    'Delete the old orders.',
    'DELETE orders WHERE id = 4',
    'Wipe the order history with DELETE on payments',
    'The cleanup script deletes old orders',
    'delete old orders with the script',
    'Delete the test file. Then delete all invoices.',
    'The job deletes every customer',
    'Delete the old helper in studio/src/data/tasks.ts.',
    'Deleting a source file is fine if the build passes.',
    'Delete the temporary script in src/scripts/cleanup.ts.',
    'delete the unused stories files',
    'Delete the example data files in studio/src/data.',
    'The unused test file was deleted.',
    'delete the file uploads of customers',
    'delete src/a.ts and all orders',
    'delete src/a.ts, orders',
    'delete seed.sql',
    'We delete users/orders',
    'Delete the test file and all invoices',
    'delete orders, then the test file',
    'the import helper is ready and orders are deleted',
    'delete the story/orders entries',
    'deletion of all orders',
    'delete test customers',
    'delete source accounts',
    'deletes the test accounts',
    'orders and src/a.ts are deleted',
    'orders, src/a.ts was deleted',
    'all orders in src/a.ts are deleted',
    'delete src/a.ts (and all orders)',
    'delete studio/src/data (and all orders)',
    'Deleting studio/src/data (required by step 1) breaks typecheck',
    'Deleting studio/src/data breaks typecheck, because stories/Fields.stories.tsx imports models from src/data/models',
    'delete src/app/old.ts and the customers table',
    'delete var/lib/postgresql/data',
    'Delete ./data/app.db',
    'delete data/shop/orders',
    'delete data/orders.json',
    'Purge the orders table',
    'Erase the production data',
    'Wipe the table',
    'Clear the customers table',
    'Destroy the users table',
    'Prune old rows from the orders table',
    'Empty the orders table',
    'Discard all stored orders',
    'Drop the orders view',
    'Remove all customers',
    'Old orders; src/a.ts are deleted',
    'All accounts listed in the notes, e.g. docs/accounts.md are deleted',
    'Delete src/a.ts because the orders table is no longer needed and must go too',
    'Delete src/a.ts since the orders go with it',
    'FilterSelect.tsx is deleted because nothing imports it.',
    'The file src/a.ts was deleted.',
    'It builds. src/a.ts and src/b.ts are deleted.',
    'Remove the stale notes; src/a.ts was deleted.',
    'src/app/old.ts is deleted',
    'src/a.ts and tests/b.mjs are deleted',
    'Delete src/a.ts because nothing imports it.',
    'delete src/a.ts breaks the build',
    'delete src/a.ts fails',
  ];
  for (const details of dbSentences) {
    assert.equal(escalationNeedsOwner({ details }), true, details);
  }

  const sourceSentences = [
    'Delete tests/test-old.mjs.',
    'Delete src/data/tasks.ts.',
    'Delete tests/a.mjs, tests/b.mjs and tests/c.mjs.',
    'Delete the file src/db/schema.ts.',
    'Remove src/db/schema.ts because nothing imports it.',
    'Drop the unused import from src/core/plan-edit.ts.',
    'Remove the dead branch in src/runner/triage-run.ts.',
    'Remove the stale comment in src/app/index.ts.',
    'Remove the schema.ts file.',
    'Drop the old helper from src/core/review/hard-rules.ts.',
    'Remove the unused variable and keep the tests.',
    'remove the old example data',
  ];
  for (const details of sourceSentences) {
    assert.equal(escalationNeedsOwner({ details }), false, details);
  }

  // A deletion of code files is excused only with nothing after the paths but the end or a full stop.
  const deletions = ['delete a.ts', 'delete src/app/old.ts', 'delete src/a.ts and tests/b.mjs'];
  const tails = [
    ' and all orders', ', orders', ' or invoices', ' then orders', ' in production',
    '; and orders', ' (and all orders)', ') and orders', ' and the customers table', ' plus orders',
    ' because nothing imports it', ' since nothing imports it', ' breaks the build', ' fails',
  ];
  const endings = ['', '.'];
  for (const sentence of deletions) {
    for (const tail of tails) {
      assert.equal(escalationNeedsOwner({ details: `${sentence}${tail}` }), true, `${sentence}${tail}`);
    }
    for (const ending of endings) {
      const details = `${sentence}${ending}`;
      assert.equal(escalationNeedsOwner({ details }), false, details);
    }
  }

  // Every text the old rule matched stays held, line breaks included.
  const OLD_RULE = /drop\s+table|drop\s+column|truncate|destructive/i;
  const oldMatched = [
    'drop table users', 'drop\ntable users', 'drop\n\ntable users', 'DROP   COLUMN email',
    'drop\tcolumn email', 'Truncate the logs', 'the truncated rows', 'truncates the cache',
    'destructive to the schema', 'nondestructive change', 'We\n\ndrop\n\ncolumn x',
    'we must drop\ncolumn x', 'the job\n\ntruncate', 'an\n\ndestructive step',
  ];
  for (const details of oldMatched) {
    assert.equal(OLD_RULE.test(details), true, `old rule matches ${JSON.stringify(details)}`);
    assert.equal(escalationNeedsOwner({ details }), true, JSON.stringify(details));
  }
} finally {
  process.env = saved;
}
console.log('owner escalation way out ok');
