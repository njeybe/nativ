import assert from 'node:assert/strict';
import { test } from 'node:test';
import { moveItem } from './reorder.mjs';

test('ArrowDown moves an item one place down', () => {
  assert.deepEqual(moveItem(['a', 'b', 'c'], 'a', 1), ['b', 'a', 'c']);
});

test('a move past the last item keeps the order', () => {
  assert.deepEqual(moveItem(['a', 'b', 'c'], 'c', 1), ['a', 'b', 'c']);
});

test('the move does not change the order it was given', () => {
  const order = ['a', 'b', 'c'];
  moveItem(order, 'a', 1);
  assert.deepEqual(order, ['a', 'b', 'c']);
});
