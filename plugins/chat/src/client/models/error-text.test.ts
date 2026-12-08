import { expect, test } from 'vitest';
import { errorTextOf } from './error-text.ts';

test('失败原因：Error 用它的消息，别的转成文字（需求 0124）', () => {
  expect(errorTextOf(new Error('取不到这段历史'))).toBe('取不到这段历史');
  expect(errorTextOf('连不上')).toBe('连不上');
  expect(errorTextOf(42)).toBe('42');
});
