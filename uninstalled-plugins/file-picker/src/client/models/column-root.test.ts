import { describe, expect, test } from 'vitest';
import { columnRoot } from './column-root.ts';

// 后台给的、从根到目标目录的每一级
const TO_PERSON = ['/', '/srv', '/srv/dev', '/srv/dev/Developer', '/srv/dev/Developer/person'];

describe('分栏的第一列', () => {
  test('头一次打开从目标的上一级开始', () => {
    expect(columnRoot(undefined, TO_PERSON)).toBe('/srv/dev/Developer');
  });

  test('原来的第一列还是目标的上级，就不变', () => {
    expect(columnRoot('/srv/dev', TO_PERSON)).toBe('/srv/dev');
  });

  test('原来的第一列就是目标本身，也不变', () => {
    expect(columnRoot('/srv/dev/Developer/person', TO_PERSON)).toBe('/srv/dev/Developer/person');
  });

  test('跳到别处去了，从目标的上一级开始', () => {
    expect(columnRoot('/mnt/Data', TO_PERSON)).toBe('/srv/dev/Developer');
  });

  test('目标是根目录时从根开始', () => {
    expect(columnRoot('/mnt/Data', ['C:\\'])).toBe('C:\\');
  });

  test('一级都没有时报错', () => {
    expect(() => columnRoot(undefined, [])).toThrow('一级都没有');
  });
});
