import { describe, expect, test } from 'vitest';
import { z } from 'zod';
import { configJsonSchema, editConfigText, readConfigText } from './config-file.ts';
import { defineConfig } from './definition.ts';

const table = z.record(z.string(), z.array(z.string().startsWith('Meta+')));
const sample = defineConfig({
  category: 'sample',
  scope: 'device',
  version: 2,
  schema: z.object({
    language: z.enum(['zh-CN', 'en']).optional().describe('界面语言'),
    overrides: z.object({ mac: table.default({}) }).default({ mac: {} }),
  }),
});

const WRITTEN_BY_HAND = `{
  // 我的设置
  "version": 2,
  "language": "en", // 先用英文
  "overrides": {
    "mac": {
      "close": ["Meta+W"], /* 关 */
    },
  },
}
`;

describe('读带注释的文件', () => {
  test('注释、行尾逗号都行', () => {
    expect(readConfigText(sample, WRITTEN_BY_HAND)).toEqual({
      kind: 'read',
      values: { language: 'en', overrides: { mac: { close: ['Meta+W'] } } },
      problems: [],
    });
  });

  test.each(['', '  \n', '// 全注释掉了\n'])('没有内容（%j）就是什么都没写', (text) => {
    expect(readConfigText(sample, text)).toEqual({ kind: 'read', values: {}, problems: [] });
  });

  test('解析不了：说出第几行第几列', () => {
    const text = '{\n  "version": 2\n  "language": "en"\n}\n';
    expect(readConfigText(sample, text)).toMatchObject({
      kind: 'broken',
      problem: { kind: 'syntax', path: [], position: { line: 3, column: 3 } },
    });
  });

  test('最外层不是对象也算解析不了', () => {
    expect(readConfigText(sample, '[1]')).toMatchObject({
      kind: 'broken',
      problem: { kind: 'syntax', position: { line: 1, column: 1 } },
    });
  });

  test('某一项不对：当没写，说出它在第几行第几列、为什么', () => {
    const text = '{\n  "language": "fr",\n  "overrides": { "mac": { "close": ["W"] } }\n}\n';
    const reading = readConfigText(sample, text);
    expect(reading).toMatchObject({
      kind: 'read',
      values: { overrides: { mac: {} } },
      problems: [
        { kind: 'invalid', path: ['language'], position: { line: 2, column: 15 } },
        {
          kind: 'invalid',
          path: ['overrides', 'mac', 'close'],
          position: { line: 3, column: 36 },
        },
      ],
    });
  });

  test('文件比程序新：认得的照用，标出来', () => {
    const reading = readConfigText(sample, '{ "version": 3, "language": "en", "new": 1 }');
    expect(reading).toMatchObject({
      kind: 'read',
      values: { language: 'en' },
      problems: [{ kind: 'newer-version', path: ['version'], position: { line: 1, column: 14 } }],
    });
  });
});

describe('改几项', () => {
  test('只动那几处：注释、排版、别的项都在', () => {
    const edited = editConfigText(sample, WRITTEN_BY_HAND, [
      { op: 'set', path: ['language'], value: 'zh-CN' },
    ]);
    expect(edited).toBe(WRITTEN_BY_HAND.replace('"en"', '"zh-CN"'));
  });

  test('加一项、去掉一项，一次做完；注释还在', () => {
    const edited = editConfigText(sample, WRITTEN_BY_HAND, [
      { op: 'set', path: ['overrides', 'mac', 'open'], value: ['Meta+O'] },
      { op: 'remove', path: ['language'] },
    ]);
    expect(edited).toContain('// 我的设置');
    expect(edited).toContain('/* 关 */');
    expect(readConfigText(sample, edited)).toEqual({
      kind: 'read',
      values: { overrides: { mac: { close: ['Meta+W'], open: ['Meta+O'] } } },
      problems: [],
    });
  });

  test.each([
    [
      '第一项：前面的注释留着',
      '{\n  // 给自己看的\n  "language": "en",\n  "version": 2\n}\n',
      '{\n  // 给自己看的\n  "version": 2\n}\n',
    ],
    [
      '最后一项：前一项的逗号一起去掉，中间的注释留着',
      '{\n  "version": 2, // 版本\n  // 语言\n  "language": "en"\n}\n',
      '{\n  "version": 2 // 版本\n  // 语言\n}\n',
    ],
    [
      '最后一项后面有行尾逗号',
      '{\n  "version": 2,\n  "language": "en",\n}\n',
      '{\n  "version": 2,\n}\n',
    ],
    ['唯一的一项', '{\n  "language": "en"\n}\n', '{\n}\n'],
    ['都写在一行里', '{ "language": "en", "version": 2 }', '{ "version": 2 }'],
    ['写在一行里的最后一项', '{ "version": 2, "language": "en" }', '{ "version": 2 }'],
    [
      '同一行后面的注释留着',
      '{\n  "language": "en", // 先用英文\n  "version": 2\n}\n',
      '{\n  // 先用英文\n  "version": 2\n}\n',
    ],
  ])('去掉%s', (_which, text, expected) => {
    expect(editConfigText(sample, text, [{ op: 'remove', path: ['language'] }])).toBe(expected);
  });

  test('去掉本来就没有的：什么都不变', () => {
    const changes = [{ op: 'remove' as const, path: ['overrides', 'other', 'x'] }];
    expect(editConfigText(sample, WRITTEN_BY_HAND, changes)).toBe(WRITTEN_BY_HAND);
  });

  test('还没有文件、文件是空的：建一份，带着 $schema 和版本', () => {
    const changes = [{ op: 'set' as const, path: ['language'], value: 'en' }];
    const created = editConfigText(sample, '', changes);
    expect(created).toBe(
      '{\n  "$schema": "../schemas/sample.schema.json",\n  "version": 2,\n  "language": "en"\n}\n',
    );
  });

  test('只剩注释的文件：注释留着，内容接在后面', () => {
    const changes = [{ op: 'set' as const, path: ['language'], value: 'en' }];
    const edited = editConfigText(sample, '// 以后再说\n', changes);
    expect(edited.startsWith('// 以后再说\n{\n')).toBe(true);
    expect(readConfigText(sample, edited)).toMatchObject({ values: { language: 'en' } });
  });

  test('中间一层写成了别的类型：那一层换成对象', () => {
    const edited = editConfigText(sample, '{ "overrides": 3 }', [
      { op: 'set', path: ['overrides', 'mac', 'open'], value: ['Meta+O'] },
    ]);
    expect(readConfigText(sample, edited)).toEqual({
      kind: 'read',
      values: { overrides: { mac: { open: ['Meta+O'] } } },
      problems: [],
    });
  });

  test('跟着文件自己的缩进', () => {
    const edited = editConfigText(sample, '{\n\t"version": 2\n}\n', [
      { op: 'set', path: ['language'], value: 'en' },
    ]);
    expect(edited).toBe('{\n\t"version": 2,\n\t"language": "en"\n}\n');
  });
});

test('导出给编辑器用的 JSON Schema：带说明，也认 $schema 和 version', () => {
  expect(configJsonSchema(sample)).toMatchObject({
    type: 'object',
    properties: {
      $schema: { type: 'string' },
      version: { type: 'integer' },
      language: { enum: ['zh-CN', 'en'], description: '界面语言' },
    },
  });
});
