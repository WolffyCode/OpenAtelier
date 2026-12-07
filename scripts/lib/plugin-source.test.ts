import { describe, expect, test } from 'vitest';
import {
  isProductSource,
  readSource,
  topLevelBindings,
  topLevelConstants,
  topLevelParameters,
} from './plugin-source.ts';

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

test.each([
  ['&&', 'const matched = value && /`/.test(text);'],
  ['||', 'const matched = value || /`/.test(text);'],
  ['??', 'const matched = value ?? /`/.test(text);'],
  ['{', 'if (value) { /`/.test(text); }'],
  ['}', 'if (value) {} /`/.test(text);'],
])('正则前缀 %s 不吞后续存储访问', (_prefix, expression) => {
  const source = readSource('sample.ts', `${expression}\nlocalStorage.getItem('key');`);
  expect(source.code).toContain('localStorage.getItem');
});

test('顶层解析共用导出位置、重导出、本地别名和 const 初始值', () => {
  const source = readSource(
    'entry.ts',
    `function helper() { const inject = 1; }\nexport const inject: string[] = [], extra = 1;\nexport { actual as config } from './config.ts';\nexport const apply: Apply = (ctx) => {};`,
  );
  expect(
    topLevelBindings(source, 'export').map(({ name, local, module }) => ({ name, local, module })),
  ).toEqual([
    { name: 'inject', local: 'inject', module: undefined },
    { name: 'extra', local: 'extra', module: undefined },
    { name: 'config', local: 'actual', module: './config.ts' },
    { name: 'apply', local: 'apply', module: undefined },
  ]);
  expect(
    topLevelConstants(source)
      .find((item) => item.name === 'inject')
      ?.initializer.map((token) => token.text),
  ).toEqual(['[', ']']);
  expect(topLevelParameters(source, 'apply')?.map((token) => token.text)).toEqual(['ctx']);
});

test('命名类型导出报真实名字，值名 type 不被当成修饰符', () => {
  const source = readSource('entry.ts', 'export { type Foo, type Bar as Renamed, type as value };');
  expect(topLevelBindings(source, 'export').map(({ name, local }) => ({ name, local }))).toEqual([
    { name: 'Foo', local: 'Foo' },
    { name: 'Renamed', local: 'Bar' },
    { name: 'value', local: 'type' },
  ]);
});
