import { describe, expect, test } from 'vitest';
import { z } from 'zod';
import { defineConfig } from './definition.ts';
import { keepValidItems, resolveConfig } from './valid-items.ts';

const keysTable = z.record(z.string(), z.array(z.string().startsWith('Meta+')));
const sample = defineConfig({
  category: 'sample',
  scope: 'device',
  version: 1,
  schema: z.object({
    language: z.enum(['zh-CN', 'en']).optional(),
    columns: z.int().min(1).default(4),
    overrides: z
      .object({ mac: keysTable.default({}), other: keysTable.default({}) })
      .default({ mac: {}, other: {} }),
    proxy: z.object({ host: z.string(), port: z.int() }).optional(),
  }),
});

describe('留下合规则的项', () => {
  test('都对：原样留着，不补默认值；不认识的键、$schema、version 不在里面', () => {
    const { values, invalid } = keepValidItems(sample, {
      $schema: '../schemas/sample.schema.json',
      version: 1,
      language: 'en',
      unknown: true,
    });
    expect(values).toEqual({ language: 'en' });
    expect(invalid).toEqual([]);
  });

  test('一项写错了：只去掉这一项，说出是哪一项，别的留着', () => {
    const { values, invalid } = keepValidItems(sample, { language: 'fr', columns: 2 });
    expect(values).toEqual({ columns: 2 });
    expect(invalid.map(({ path }) => path)).toEqual([['language']]);
  });

  test('数组里有一个写错：整个数组不要，同一张表里别的留着', () => {
    const { values, invalid } = keepValidItems(sample, {
      overrides: { mac: { close: ['Meta+W', 'Hyper+W'], open: ['Meta+O'], none: [] } },
    });
    expect(values).toEqual({ overrides: { mac: { open: ['Meta+O'], none: [] } } });
    expect(invalid.map(({ path }) => path)).toEqual([['overrides', 'mac', 'close']]);
  });

  test('几处都写错：一处处说出来', () => {
    const { values, invalid } = keepValidItems(sample, {
      language: 1,
      columns: 0,
      overrides: { mac: { close: 'Meta+W' }, other: 3 },
    });
    expect(values).toEqual({ overrides: { mac: {} } });
    expect(invalid.map(({ path }) => path.join('.')).toSorted()).toEqual([
      'columns',
      'language',
      'overrides.mac.close',
      'overrides.other',
    ]);
  });

  test('一组里少写了必填的：整组不要', () => {
    const { values, invalid } = keepValidItems(sample, { columns: 2, proxy: { host: 'a' } });
    expect(values).toEqual({ columns: 2 });
    expect(invalid.map(({ path }) => path)).toEqual([['proxy']]);
  });
});

describe('补上默认值', () => {
  test('写了的用写了的，没写的用默认值；不合规则的当没写', () => {
    expect(resolveConfig(sample, { columns: 2, language: 'fr' })).toEqual({
      columns: 2,
      overrides: { mac: {}, other: {} },
    });
  });
});
