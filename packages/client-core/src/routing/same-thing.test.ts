import { expect, test } from 'vitest';
import { isSameJson } from './same-thing.ts';

test('对象不管键的顺序，数组按顺序比，类型不同就不一样', () => {
  expect(isSameJson({ a: 1, b: { c: [1, 2] } }, { b: { c: [1, 2] }, a: 1 })).toBe(true);
  expect(isSameJson([1, 2], [2, 1])).toBe(false);
  expect(isSameJson({ a: 1 }, { a: 1, b: 2 })).toBe(false);
  expect(isSameJson({ a: 1, b: undefined }, { a: 1, c: undefined })).toBe(false);
  expect(isSameJson([1], { 0: 1 })).toBe(false);
  expect(isSameJson(null, {})).toBe(false);
  expect(isSameJson('x', 'x')).toBe(true);
});
