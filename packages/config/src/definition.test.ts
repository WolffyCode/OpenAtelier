import { expect, test } from 'vitest';
import { z } from 'zod';
import { defineConfig } from './definition.ts';

test('定义时就查：空文件要能得出完整的默认值', () => {
  expect(() =>
    defineConfig({ category: 'board', version: 1, schema: z.object({ columns: z.number() }) }),
  ).toThrow('board');
  const board = defineConfig({
    category: 'board',
    version: 1,
    schema: z.object({ columns: z.number().default(4) }),
  });
  expect(board).toMatchObject({ category: 'board', version: 1 });
});

test('定义时就查：分类名就是文件名，只能是小写字母、数字和短横线', () => {
  const schema = z.object({});
  expect(() => defineConfig({ category: '../secrets', version: 1, schema })).toThrow('../secrets');
  expect(() => defineConfig({ category: 'Board', version: 1, schema })).toThrow('Board');
  expect(() => defineConfig({ category: 'open-rules', version: 1, schema })).not.toThrow();
});

test('定义时就查：不能占用每个文件都有的 $schema 和 version', () => {
  const schema = z.object({ version: z.string().optional() });
  expect(() => defineConfig({ category: 'board', version: 1, schema })).toThrow('version');
});
