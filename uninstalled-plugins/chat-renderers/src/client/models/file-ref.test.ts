import { expect, test } from 'vitest';
import { fileRefOf } from './file-ref.ts';

test('路径、带行号的、只有文件名的都认', () => {
  expect(fileRefOf('src/client/a.ts')).toEqual({
    path: 'src/client/a.ts',
    name: 'a.ts',
    line: null,
  });
  expect(fileRefOf('a.test.tsx:12')).toEqual({ path: 'a.test.tsx', name: 'a.test.tsx', line: 12 });
  expect(fileRefOf('src/a.ts:12-20')).toMatchObject({ path: 'src/a.ts', line: 12 });
  expect(fileRefOf('src/a.ts:12:5')).toMatchObject({ line: 12 });
  expect(fileRefOf('./docs/说明.md')).toMatchObject({ name: '说明.md' });
});

test('像但不是的不认：方法调用、版本号、域名、网址、包名、命令、目录', () => {
  const others = [
    'Math.max',
    'v1.2',
    'example.com',
    'https://example.com/a.ts',
    'Node.js',
    '@scope/pkg.js',
    'pnpm test a.ts',
    'src/client',
    'fn(a.ts)',
    '',
  ];
  expect(others.filter((text) => fileRefOf(text) !== null)).toEqual([]);
});
