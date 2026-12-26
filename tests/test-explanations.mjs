import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  checkExplanation, escalationStore, readExplanation, readExplanationRecord, reversibleLine, riskLine,
  saveExplanation,
} from '../src/modules/governance/index.ts';
import { EXPLAIN_EXAMPLES } from '../src/core/review/rubric.ts';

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

// Everyday sentences pass: brand names, dates, prices, percentages, web and e-mail addresses,
// version words, names with apostrophes or capitals, accented words, and everyday "gate" and "baseline".
const everyday = [
  'Customers can pay with an iPhone.',
  'The shop sells the new iPad Air.',
  'Owners can read reports on an iPod or iPad.',
  'Updates the iOS app for every shopper.',
  'Syncs photos through iCloud.',
  'Sends the receipt by iMessage.',
  'Lists the item on eBay.',
  'Sells eSIM plans to travelers.',
  'Adds the eBook to the catalog.',
  'Works on macOS and watchOS.',
  'Supports iPhones and iPads at the counter.',
  "Shows the price on the shopper's iPhone screen.",
  'Support runs 24/7/365 at $12.50 per month.',
  'Books the event for 12/24/2026.',
  'Raises the fee by 8% this year.',
  'Ships to the card address and/or the store.',
  'Customers can visit shop.example.com to buy online.',
  'Send questions to help@shop.example.com.',
  'Keep version 2 of the price list.',
  "Ask O'Neill and McDonald to confirm the order.",
  'Kumusta po! Salamat sa inyong pagbili.',
  'Confirm the order for mañana at the café.',
  'The gate for the parking lot stays open.',
  'Staff check the gate at the airport.',
  'The event starts at the garden gate.',
  'The baseline sales figure stays the same.',
  'The team sets the baseline budget for next year.',
  'Ask for the price of 3 bags.',
];
for (const text of everyday) {
  assert.deepEqual(fieldsOf(withField('yesEffect', text)), [], text);
}

// Technical text is refused, and the message says what to write.
const jargon = {
  'task id': 'Ready after task-12 is done.',
  'file name': 'Changes the file cart-merge.ts.',
  'backticks': 'Uses `cartMerge` here.',
  camelCase: 'Runs the cartMerge step.',
  snake_case: 'Runs the cart_merge step.',
  flag: 'Runs with --force on.',
  call: 'Calls mergeCarts() on sign-in.',
  'commit hash': 'Matches commit 3fa9c21b.',
  'file path': 'Changes src/cart/merge.ts files.',
  'folder path': 'Updates src/shop/cart/index.ts.',
  'gate passes': 'Changes the order after the gate passes.',
  'quality gate': 'Runs the quality gate before sign-in.',
  'verification gate': 'Needs the verification gate to pass.',
  'completion gate': 'Run the completion gate first.',
  'rules baseline': 'Updates the rules baseline.',
  'baseline violations': 'Clears the baseline violations list.',
  schema: 'Uses the database schema for orders.',
  regex: 'Runs the regex on the input.',
  'api contract': 'Sends the API contract to the shop.',
  cli: 'Calls the CLI to sync the order.',
  worktree: 'Re-runs the worktree merge.',
  'verify command': 'Sets the verify command to npm test.',
  'target files': 'Adds it to target files.',
  refactor: 'Refactor the cart code.',
};
for (const [name, text] of Object.entries(jargon)) {
  const errors = checkExplanation(withField('yesEffect', text));
  assert.deepEqual(errors.map((e) => e.field), ['yesEffect'], name);
  assert.match(errors[0].message, /Describe it in plain words|internal term/, name);
  assert.doesNotMatch(errors[0].message, /^yesEffect/, name);
}
assert.deepEqual(fieldsOf(withField('yesEffect', 'Keeps the cart for the shopper.')), []);
assert.deepEqual(fieldsOf(withField('noEffect', 'The gate stays closed.')), []);
assert.match(checkExplanation(withField('noEffect', 'The gate passes after each save.'))[0].message, /gate/);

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

// Work words are refused in the question and effects, not in labels.
for (const phrase of ['the plan', 'the scope', 'clear code', 'error code', 'report is filed', 'the request']) {
  const errors = checkExplanation(withField('noEffect', `Changes ${phrase} for sign-in.`));
  assert.deepEqual(errors.map((e) => e.field), ['noEffect'], phrase);
  assert.match(errors[0].message, /describes the work, not the result/, phrase);
}
assert.deepEqual(fieldsOf(withField('question', 'Should the request go ahead?')), ['question']);
assert.deepEqual(fieldsOf(withField('yesLabel', 'Approve the request')), []);
assert.deepEqual(fieldsOf(withField('yesEffect', 'The planning meeting moves to Monday.')), []);

// Unknown is a choice only for a review or a rewrite, and only an unknown reason may be empty.
const unknownRisk = { ...plain, riskLevel: 'unknown', riskReason: '', reversible: 'unknown', reversibleNote: '' };
assert.deepEqual(checkExplanation(unknownRisk, 'review'), []);
assert.deepEqual(checkExplanation(unknownRisk, 'rewrite'), []);
assert.deepEqual(fieldsOf(unknownRisk), ['riskLevel', 'reversible']);
assert.deepEqual(fieldsOf({ ...unknownRisk, riskLevel: 'medium' }), ['riskReason', 'reversible']);
assert.deepEqual(fieldsOf({ ...plain, riskReason: '' }), ['riskReason']);
assert.deepEqual(fieldsOf({ ...plain, riskLevel: 'unknown' }), ['riskLevel']);

// The owner reads the plain line: unknown says the request does not state it.
assert.equal(riskLine(unknownRisk), 'The request does not say how risky this is.');
assert.equal(reversibleLine(unknownRisk), 'The request does not say whether this can be undone.');
assert.equal(riskLine(plain), `Risk: medium. ${plain.riskReason}`);
assert.equal(reversibleLine(plain), `Reversible: partly. ${plain.reversibleNote}`);

// The approved examples still pass for a review; the behind-the-scenes one is unknown on purpose.
for (const example of EXPLAIN_EXAMPLES) {
  assert.deepEqual(checkExplanation(example, 'review'), [], example.question);
}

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

// The record reader returns the saved entry with its author for the same version only.
assert.equal(readExplanationRecord(root, key), null);
assert.equal(readExplanationRecord(root, { ...key, version: 'v2' }).author.from, 'request');
assert.deepEqual(readExplanationRecord(root, { ...key, version: 'v2' }).explanation, plain);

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
