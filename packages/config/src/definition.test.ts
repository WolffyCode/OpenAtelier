import { expect, test } from 'vitest';
import { configPaths } from './paths.ts';
import { z } from 'zod';
import { assertConfigScope, defineConfig, isConfigDefinition } from './definition.ts';

test('定义时就查：空文件要能得出完整的默认值', () => {
  expect(() =>
    defineConfig({
      category: 'board',
      scope: 'device',
      version: 1,
      schema: z.object({ columns: z.number() }),
    }),
  ).toThrow('board');
  const board = defineConfig({
    category: 'board',
    scope: 'device',
    version: 1,
    schema: z.object({ columns: z.number().default(4) }),
  });
  expect(board).toMatchObject({ category: 'board', scope: 'device', version: 1 });
});

test('定义时就查：分类名就是文件名，只能是小写字母、数字和短横线', () => {
  const schema = z.object({});
  expect(() =>
    defineConfig({ category: '../secrets', scope: 'device', version: 1, schema }),
  ).toThrow('../secrets');
  expect(() => defineConfig({ category: 'Board', scope: 'device', version: 1, schema })).toThrow(
    'Board',
  );
  expect(() =>
    defineConfig({ category: 'open-rules', scope: 'device', version: 1, schema }),
  ).not.toThrow('配置分类');
});

test('定义时就查：范围只能是 device 或 host，不经类型检查的（插件的 js）没写、写错都抛（需求 0245）', () => {
  const schema = z.object({});
  for (const scope of [undefined, 'user', 'Host']) {
    const declared: unknown = { category: 'board', scope, version: 1, schema };
    // 模拟插件 js 里不合类型的声明
    expect(() => Reflect.apply(defineConfig, undefined, [declared])).toThrow('scope');
  }
  expect(defineConfig({ category: 'board', scope: 'host', version: 1, schema }).scope).toBe('host');
});

test('读写前核范围：不是这个范围的分类抛错（需求 0245）', () => {
  const device = defineConfig({
    category: 'board',
    scope: 'device',
    version: 1,
    schema: z.object({}),
  });
  expect(() => assertConfigScope(device, 'device')).not.toThrow();
  expect(() => assertConfigScope(device, 'host')).toThrow('device 范围');
});

test('定义时就查：不能占用每个文件都有的 $schema 和 version', () => {
  const schema = z.object({ version: z.string().optional() });
  expect(() => defineConfig({ category: 'board', scope: 'device', version: 1, schema })).toThrow(
    'version',
  );
});

test('插件 id 分类可用，声明身份只认经过校验的对象', () => {
  const config = defineConfig({
    category: 'alice.req-board',
    scope: 'device',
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
    expect(() =>
      defineConfig({ category, scope: 'device', version: 1, schema: z.object({}) }),
    ).toThrow('配置分类');
  }
});

test('配置路径和 schema 引用按分类计算，路径穿越会拒绝', () => {
  expect(configPaths('general')).toEqual({
    file: 'config/general.json',
    schema: 'schemas/general.schema.json',
    schemaReference: '../schemas/general.schema.json',
  });
  expect(configPaths('alice.req-board')).toEqual({
    file: 'config/plugins/alice.req-board.json',
    schema: 'schemas/alice.req-board.schema.json',
    schemaReference: '../../schemas/alice.req-board.schema.json',
  });
  expect(() => configPaths('../escape')).toThrow('配置分类');
});
