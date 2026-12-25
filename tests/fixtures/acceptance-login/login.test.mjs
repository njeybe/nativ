import test from 'node:test';
import assert from 'node:assert/strict';
import { createAuth } from './login.mjs';

const users = { ada: 'secret' };

test('accepts valid credentials', () => {
  assert.equal(createAuth(users).login('ada', 'secret').ok, true);
});

test('rejects an invalid password', () => {
  const result = createAuth(users).login('ada', 'wrong');
  assert.deepEqual(result, { ok: false, reason: 'invalid' });
});

test('creates a session after a valid login', () => {
  const auth = createAuth(users);
  const { session } = auth.login('ada', 'secret');
  assert.equal(auth.hasSession(session), true);
});
