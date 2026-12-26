// The example explanations Studio's fixture uses must pass the checks nativ applies before saving,
// and an example nativ would refuse must fail them.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkExplanation } from '../src/core/explain/format.ts';
import { fixtureExplanations, shopExplanation } from '../studio/tests/fixture.ts';

test('every explanation in the fixture passes the checks nativ applies before it is saved', () => {
  for (const explanation of fixtureExplanations) {
    assert.deepEqual(checkExplanation(explanation), []);
  }
});

test('example data nativ would refuse fails the same checks', () => {
  const withId = { ...shopExplanation, question: 'Should esc-1 continue?' };
  assert.notDeepEqual(checkExplanation(withId), []);
  const genericAdvice = { ...shopExplanation, advice: 'Continue' };
  assert.notDeepEqual(checkExplanation(genericAdvice), []);
});
