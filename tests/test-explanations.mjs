import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { checkExplanation, escalationStore, readExplanation, saveExplanation }
  from '../src/modules/governance/index.ts';

const plain = {
  question: 'Should we keep both carts when a shopper signs in?',
  yesEffect: 'Items from the guest cart are added to the saved cart.',
  noEffect: 'The saved cart replaces the guest cart, as it does today.',
  yesLabel: 'Keep both carts',
  noLabel: 'Keep only the saved cart',
  riskLevel: 'medium',
  riskReason: 'A shopper could see an item they did not expect at checkout.',
  reversible: 'partly',
  reversibleNote: 'Merged items stay in the cart until the shopper removes them.',
  advice: 'yes',
  adviceReason: 'The shop team reviewed this case and prefers keeping both carts.',
};
const withField = (field, value) => ({ ...plain, [field]: value });
const fieldsOf = (raw) => checkExplanation(raw).map((e) => e.field);

assert.deepEqual(checkExplanation(plain), []);
assert.deepEqual(checkExplanation(withField('advice', 'none')), []);
assert.equal(checkExplanation(null)[0].field, 'explanation');

// Text a business owner cannot read is refused, and the message says what to write.
const jargon = {
  'task id': 'Ready after task-12 is done.',
  'file name': 'Changes the file cart-merge.ts.',
  'backticks': 'Uses `cartMerge` here.',
  camelCase: 'Runs the cartMerge step.',
  snake_case: 'Runs the cart_merge step.',
  flag: 'Runs with --force on.',
  call: 'Calls mergeCarts() on sign-in.',
  'commit hash': 'Matches commit 3fa9c21b.',
  'internal word': 'Changes the checkout gate.',
  'file path': 'Changes src/cart/merge.ts files.',
};
for (const [name, text] of Object.entries(jargon)) {
  const errors = checkExplanation(withField('yesEffect', text));
  assert.deepEqual(errors.map((e) => e.field), ['yesEffect'], name);
  assert.match(errors[0].message, /Describe it in plain words|internal term/, name);
}
assert.deepEqual(fieldsOf(withField('yesEffect', 'Keeps the cart for the shopper.')), []);
assert.match(checkExplanation(withField('noEffect', 'The gate stays closed.'))[0].message, /gate/);

// Labels name the action, differ, and are not the generic words.
assert.deepEqual(fieldsOf(withField('yesLabel', 'Approve')), ['yesLabel']);
assert.deepEqual(fieldsOf(withField('noLabel', 'No')), ['noLabel']);
assert.deepEqual(fieldsOf(withField('noLabel', 'keep both carts')), ['noLabel']);
assert.deepEqual(fieldsOf(withField('noLabel', 'x'.repeat(33))), ['noLabel']);

// Question, limits and the advice reason.
assert.deepEqual(fieldsOf(withField('question', 'Keep both carts')), ['question']);
assert.deepEqual(fieldsOf(withField('question', `${'a'.repeat(120)}?`)), ['question']);
assert.deepEqual(fieldsOf(withField('yesEffect', 'a'.repeat(201))), ['yesEffect']);
assert.deepEqual(fieldsOf(withField('adviceReason', '')), ['adviceReason']);
assert.deepEqual(fieldsOf(withField('advice', 'no')), []);
assert.deepEqual(fieldsOf(withField('advice', 'maybe')), ['advice']);
assert.deepEqual(fieldsOf(withField('riskLevel', 'severe')), ['riskLevel']);
assert.deepEqual(fieldsOf(withField('reversible', 'sometimes')), ['reversible']);

// Saving: only the exact version reads back; another version is stale; a refusal writes nothing.
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'explanations-'));
fs.mkdirSync(path.join(root, '.ai'));
const file = path.join(fs.realpathSync(root), '.ai', 'explanations.json');
const key = { kind: 'escalation', ref: 'esc-01', version: 'v1' };
const author = { role: 'architect', from: 'request' };
assert.equal(readExplanation(root, key), null);

const refused = saveExplanation(root, key, withField('question', 'Use task-12?'), author);
assert.equal(refused.saved, false);
assert.equal(fs.existsSync(file), false);

const saved = saveExplanation(root, key, plain, author);
assert.equal(saved.saved, true);
assert.deepEqual(readExplanation(root, key), saved.entry.explanation);
assert.equal(readExplanation(root, { ...key, version: 'v2' }), 'stale');

const replaced = saveExplanation(root, { ...key, version: 'v2' }, plain, author);
assert.equal(replaced.saved, true);
assert.equal(readExplanation(root, key), 'stale');
assert.deepEqual(readExplanation(root, { ...key, version: 'v2' }), plain);

// Keys are separate per kind and ref; the store keeps the newest 500, newest first.
assert.equal(readExplanation(root, { kind: 'lesson', ref: 'esc-01', version: 'v2' }), null);
for (let n = 0; n < 501; n++) {
  saveExplanation(root, { kind: 'lesson', ref: `learn-${n}`, version: 'v1' }, plain, author);
}
const stored = JSON.parse(fs.readFileSync(file, 'utf8')).entries;
assert.equal(stored.length, 500);
assert.equal(stored[0].ref, 'learn-500');
assert.equal(readExplanation(root, { kind: 'escalation', ref: 'esc-01', version: 'v2' }), null);

assert.equal(escalationStore.escalationPath(root), path.join(fs.realpathSync(root), '.ai', 'escalation.json'));
fs.rmSync(root, { recursive: true, force: true });
console.log('explanations: ok');
