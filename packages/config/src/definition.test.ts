import { expect, test } from 'vitest';
import { configPaths } from './paths.ts';
import { z } from 'zod';
import { defineConfig, isConfigDefinition } from './definition.ts';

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
  expect(() => defineConfig({ category: 'open-rules', version: 1, schema })).not.toThrow(
    '配置分类',
  );
});

test('定义时就查：不能占用每个文件都有的 $schema 和 version', () => {
  const schema = z.object({ version: z.string().optional() });
  expect(() => defineConfig({ category: 'board', version: 1, schema })).toThrow('version');
});

test('插件 id 分类可用，声明身份只认经过校验的对象', () => {
  const config = defineConfig({
    category: 'alice.demo-settings',
    version: 1,
    schema: z.object({}),
  });
  expect(isConfigDefinition(config)).toBe(true);
  expect(isConfigDefinition({ ...config })).toBe(false);
  expect(isConfigDefinition(null)).toBe(false);
  for (const category of [
    'alice../board',
    'alice.board/other',
    'Alice.board',
    'alice.board.more',
  ]) {
    expect(() => defineConfig({ category, version: 1, schema: z.object({}) })).toThrow('配置分类');
  }
});

test('配置路径和 schema 引用按分类计算，路径穿越会拒绝', () => {
  expect(configPaths('general')).toEqual({
    file: 'config/general.json',
    schema: 'schemas/general.schema.json',
    schemaReference: '../schemas/general.schema.json',
  });
  expect(configPaths('alice.demo-settings')).toEqual({
    file: 'config/plugins/alice.demo-settings.json',
    schema: 'schemas/alice.demo-settings.schema.json',
    schemaReference: '../../schemas/alice.demo-settings.schema.json',
  });
  expect(() => configPaths('../escape')).toThrow('配置分类');
});
