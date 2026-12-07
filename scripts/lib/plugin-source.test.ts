import { describe, expect, test } from 'vitest';
import { isProductSource, readSource } from './plugin-source.ts';

describe('源码词法扫描', () => {
  test('正则里的注释符号、井号不破坏扫描，也不陷入循环', () => {
    const source = readSource('sample.ts', 'const pattern = /^#[0-9a-f]{6}$/i; ctx.fs.read();');
    expect(source.code).toContain('ctx.fs.read()');
    expect(source.tokens.some((token) => token.text === 'fs')).toBe(true);
  });
  test('模板字符串里的文案不算代码，插值中的访问仍然可见', () => {
    const source = readSource(
      'sample.ts',
      '`ctx.fake ${ctx.fs.read()} navigator.clipboard ${ { value: ctx.app.version }.value }`',
    );
    expect(source.code).not.toContain('ctx.fake');
    expect(source.code).not.toContain('navigator.clipboard');
    expect(source.code).toContain('ctx.fs.read()');
    expect(source.code).toContain('ctx.app.version');
  });
  test.each([
    'a.test.ts',
    'a.spec.tsx',
    'src/testing/helper.ts',
    'src/model/testing.ts',
    'src/a-testing.tsx',
  ])('测试夹具不算产品源码 %s', (path) => {
    expect(isProductSource(path)).toBe(false);
  });
});
