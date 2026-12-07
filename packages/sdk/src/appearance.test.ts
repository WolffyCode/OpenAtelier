import { describe, expect, test } from 'vitest';
import {
  cleanFontName,
  DEFAULT_CODE_FONT_STACK,
  fontStackOf,
  MAX_FONT_NAME_LENGTH,
} from './appearance.ts';

describe('字体名（需求 0103）', () => {
  test('去掉能跳出 CSS 值的字符和换行，最长 200 字', () => {
    expect(cleanFontName(' Monaco; } body { color: red ')).toBe('Monaco  body  color: red');
    expect(cleanFontName('Menlo\nMonaco')).toBe('Menlo Monaco');
    expect(cleanFontName('x'.repeat(MAX_FONT_NAME_LENGTH + 10))).toHaveLength(MAX_FONT_NAME_LENGTH);
  });

  test('没填：默认栈；填了：后面接上默认栈，有空格的名字加引号，通用字族和已经加了引号的照写', () => {
    expect(fontStackOf('', DEFAULT_CODE_FONT_STACK)).toBe(DEFAULT_CODE_FONT_STACK);
    expect(fontStackOf("JetBrains Mono, 'Fira Code', Menlo, monospace", 'serif')).toBe(
      "'JetBrains Mono', 'Fira Code', Menlo, monospace, serif",
    );
  });

  test('代码默认栈：Monaco 打头，monospace 在中文字体前面（Windows 上英文才是等宽的）', () => {
    const families = DEFAULT_CODE_FONT_STACK.split(',').map((family) => family.trim());
    expect(families[0]).toBe('Monaco');
    expect(families.indexOf('monospace')).toBeLessThan(families.indexOf("'Microsoft YaHei'"));
  });
});
