import { RemoteError, STATE_NAME_MAX_LENGTH } from '@openatelier/protocol';
import { z } from 'zod';
import { describe, expect, test, vi } from 'vitest';
import {
  defineState,
  defaultStateValue,
  isStateDefinition,
  isSameStateVersion,
  isStatesDeclaration,
  parseStateJson,
  parseStateValue,
  readStateValue,
  readStoredState,
} from './state.ts';

const recent = defineState({ name: 'recent', version: 1, schema: z.array(z.string()).default([]) });
const counter = defineState({
  name: 'count',
  version: 2,
  schema: z.number().int().default(0),
});
const settings = defineState({
  name: 'settings',
  version: 1,
  schema: z
    .object({ limit: z.number().int().default(5), note: z.string().optional() })
    .default({ limit: 5 }),
});
const INVALID_INPUT = expect.objectContaining({ code: 'INVALID_INPUT' });

describe('声明一份状态', () => {
  test('schema 可以是数组、数字、对象：默认值在定义时算好，冻结的，每次是同一个对象', () => {
    expect(defaultStateValue(recent)).toEqual([]);
    expect(defaultStateValue(counter)).toBe(0);
    const limit = defaultStateValue(settings).limit;
    expect(limit).toBe(5);
    expect(defaultStateValue(recent)).toBe(defaultStateValue(recent));
    expect(Object.isFrozen(defaultStateValue(recent))).toBe(true);
    expect(Object.isFrozen(defaultStateValue(settings))).toBe(true);
    // 冻结的：改不动，要改只能 update
    expect(() => {
      defaultStateValue(settings).limit = 9;
    }).toThrow(TypeError);
  });

  test('默认值就是存下来的那个样子：没写的项不补 undefined', () => {
    expect(defaultStateValue(settings)).toEqual({ limit: 5 });
    expect(Object.keys(defaultStateValue(settings))).toEqual(['limit']);
  });

  test('名字、版本、默认值不对：定义时就抛错', () => {
    const schema = z.string().default('');
    for (const name of ['../escape', 'a/b', '', 'Upper', '2x']) {
      expect(() => defineState({ name, version: 1, schema })).toThrow('状态名');
    }
    for (const version of [0, -1, 1.5]) {
      expect(() => defineState({ name: 'valid', version, schema })).toThrow('正整数');
    }
    expect(() => defineState({ name: 'valid', version: 1, schema: z.string() })).toThrow(
      '没有默认值',
    );
  });

  test('默认值存不成 JSON：日期、存回去读不出原来样子的，定义时就不要', () => {
    expect(() =>
      defineState({ name: 'day', version: 1, schema: z.date().default(new Date(0)) }),
    ).toThrow('存不成 JSON');
    expect(() =>
      defineState({
        name: 'drift',
        version: 1,
        schema: z
          .number()
          .transform((value) => value + 1)
          .default(1),
      }),
    ).toThrow('存不成 JSON');
  });

  test('默认值自己就不合声明的，定义时就抛错', () => {
    expect(() =>
      defineState({ name: 'nan', version: 1, schema: z.number().default(Number.NaN) }),
    ).toThrow('不合自己的规则');
    expect(() =>
      // @ts-expect-error 故意写错：数字的数组里放一个字符串
      defineState({ name: 'mixed', version: 1, schema: z.array(z.number()).default(['x']) }),
    ).toThrow('不合自己的规则');
  });

  test('写出来的默认值自己就不合声明的（限最小 1、默认给了 0），定义时就抛错', () => {
    expect(() =>
      defineState({
        name: 'floor',
        version: 1,
        schema: z.object({ limit: z.number().int().min(1).default(5) }).default({ limit: 0 }),
      }),
    ).toThrow('不合自己的规则');
  });

  test('造出来的声明是冻结的：名字、版本、规则都改不动（状态名就是 host 上的文件名）', () => {
    expect(Object.isFrozen(recent)).toBe(true);
    expect(Reflect.set(recent, 'name', '../../escaped')).toBe(false);
    expect(Reflect.set(recent, 'version', 99)).toBe(false);
    expect(recent.name).toBe('recent');
    expect(recent.version).toBe(1);
  });

  test('名字太长也不要：写盘时临时文件名比正式文件名还长一截', () => {
    const tooLong = 'a'.repeat(STATE_NAME_MAX_LENGTH + 1);
    expect(() =>
      defineState({ name: tooLong, version: 1, schema: z.number().int().default(0) }),
    ).toThrow('太长');
    const longest = defineState({
      name: 'a'.repeat(STATE_NAME_MAX_LENGTH),
      version: 1,
      schema: z.number().int().default(0),
    });
    expect(longest.name).toHaveLength(STATE_NAME_MAX_LENGTH);
  });

  test('只有 defineState 给的才是声明；states 要是数组、里面都是声明、名字不重复', () => {
    const other = defineState({ name: 'other', version: 1, schema: z.string().default('') });
    expect(isStateDefinition(recent)).toBe(true);
    expect(isStateDefinition({ ...recent })).toBe(false);
    expect(isStatesDeclaration([recent, other])).toBe(true);
    expect(isStatesDeclaration([])).toBe(true);
    expect(isStatesDeclaration([recent, { ...other }])).toBe(false);
    expect(isStatesDeclaration([recent, defineState(recent)])).toBe(false);
    expect(isStatesDeclaration({ recent })).toBe(false);
    expect(isStatesDeclaration(undefined)).toBe(false);
  });
});

describe('读存下来的那份', () => {
  test('两份声明是不是同一个状态只比版本：规则是新的对象不算不同，版本不同才算', () => {
    // 模块重新执行一遍（热重载、换代数）：规则是重新建出来的对象，版本不变
    const sameVersion = defineState({
      name: 'recent',
      version: 1,
      schema: z.array(z.string()).default([]),
    });
    const nextVersion = defineState({ name: 'recent', version: 2, schema: recent.schema });
    expect(isSameStateVersion(recent, recent)).toBe(true);
    expect(isSameStateVersion(recent, sameVersion)).toBe(true);
    expect(isSameStateVersion(recent, nextVersion)).toBe(false);
  });

  test('没存过：默认值、revision 是 0，不算错、不记日志', () => {
    const warn = vi.fn<(message: string) => void>();
    expect(readStoredState(counter, undefined, warn)).toEqual({ value: 0, json: 0, revision: 0 });
    expect(readStoredState(recent, undefined, warn)).toEqual({ value: [], json: [], revision: 0 });
    expect(warn).not.toHaveBeenCalled();
  });

  test('读得懂：value 按声明解析、冻结，json 是存着的原样，revision 照文件里的', () => {
    const warn = vi.fn<(message: string) => void>();
    expect(readStoredState(counter, { version: 2, revision: 5, value: 5 }, warn)).toEqual({
      value: 5,
      json: 5,
      revision: 5,
    });
    const reading = readStoredState(
      settings,
      { version: 1, revision: 7, value: { note: '留着' } },
      warn,
    );
    // 缺的项补上默认值给插件；传出去、存着的还是原样
    expect(reading).toEqual({
      value: { limit: 5, note: '留着' },
      json: { note: '留着' },
      revision: 7,
    });
    expect(Object.isFrozen(reading.value)).toBe(true);
    expect(warn).not.toHaveBeenCalled();
  });

  test.each([
    ['少了 revision', { version: 2, value: 5 }],
    ['revision 不是非负整数', { version: 2, revision: -1, value: 5 }],
    ['版本不是正整数', { version: '2', revision: 3, value: 5 }],
    ['值的里面有存不下的东西', { version: 2, revision: 3, value: { a: undefined } }],
    ['整份都不是对象', '写坏了'],
  ])('%s：当读不懂，记日志、value 和 json 都是默认值，revision 当 0', (_why, stored) => {
    const warn = vi.fn<(message: string) => void>();
    expect(readStoredState(counter, stored, warn)).toEqual({ value: 0, json: 0, revision: 0 });
    expect(warn).toHaveBeenCalledTimes(1);
  });

  test.each([1, 3])(
    '版本是 %s、声明的是 2：用默认值，revision 照文件里的，下一次写从它往上加',
    (version) => {
      const warn = vi.fn<(message: string) => void>();
      expect(readStoredState(counter, { version, revision: 7, value: 5 }, warn)).toEqual({
        value: 0,
        json: 0,
        revision: 7,
      });
      expect(warn).toHaveBeenCalledTimes(1);
      expect(warn.mock.calls[0]?.[0]).toContain('版本是');
    },
  );

  test('值不合声明：用默认值、revision 照文件里的', () => {
    const warn = vi.fn<(message: string) => void>();
    expect(readStoredState(settings, { version: 1, revision: 4, value: 'bad' }, warn)).toEqual({
      value: { limit: 5 },
      json: { limit: 5 },
      revision: 4,
    });
    expect(warn).toHaveBeenCalledTimes(1);
  });

  test('parseStateJson：同一份 JSON 每次读出来是同一个冻结的对象，换了 JSON 才是新的', () => {
    const json = ['a'];
    const first = parseStateJson(recent, json);
    expect(parseStateJson(recent, json)).toBe(first);
    expect(Object.isFrozen(first)).toBe(true);
    expect(parseStateJson(recent, ['a'])).not.toBe(first);
    expect(parseStateJson(recent, ['a'])).toEqual(['a']);
  });

  test('parseStateJson：读不懂的给默认值（就是那个固定的默认对象），不抛错', () => {
    expect(parseStateJson(recent, 'not a list')).toBe(defaultStateValue(recent));
    expect(parseStateJson(recent, undefined)).toBe(defaultStateValue(recent));
  });

  test('readStateValue：不合声明记日志、给默认值；读得懂的给冻结的值', () => {
    const warn = vi.fn<(message: string) => void>();
    expect(readStateValue(recent, ['a', 'b'], warn)).toEqual(['a', 'b']);
    expect(Object.isFrozen(readStateValue(recent, ['a'], warn))).toBe(true);
    expect(readStateValue(recent, 'not a list', warn)).toBe(defaultStateValue(recent));
    expect(warn).toHaveBeenCalledTimes(1);
  });
});

describe('校验要写进去的新值', () => {
  test('先过一遍 JSON 再按声明校验：值为 undefined 的项丢掉，交回的是过完 JSON 的原值', () => {
    expect(parseStateValue(settings, { limit: 3, note: undefined })).toEqual({ limit: 3 });
    expect(parseStateValue(settings, { note: 'hi' })).toEqual({ note: 'hi' });
    expect(parseStateValue(counter, 5)).toBe(5);
    expect(parseStateValue(recent, ['a', 'b'])).toEqual(['a', 'b']);
    // 数组里的 undefined 过完 JSON 是 null，照样按声明判：这份数组要的是字符串
    expect(() => parseStateValue(recent, ['a', undefined, 'b'])).toThrow(INVALID_INPUT);
  });

  test('先过 JSON、后校验：日期过完 JSON 是字符串，按字符串判', () => {
    const day = defineState({ name: 'day', version: 1, schema: z.string().default('') });
    expect(parseStateValue(day, new Date(0))).toBe('1970-01-01T00:00:00.000Z');
    expect(() => parseStateValue(counter, new Date(0))).toThrow(INVALID_INPUT);
  });

  test('存不成 JSON：顶层是 undefined、函数，或者有循环引用，INVALID_INPUT', () => {
    const cyclic: Record<string, unknown> = {};
    cyclic.self = cyclic;
    for (const candidate of [undefined, () => 1, cyclic]) {
      expect(() => parseStateValue(recent, candidate)).toThrow(INVALID_INPUT);
      expect(() => parseStateValue(recent, candidate)).toThrow(RemoteError);
    }
  });

  test('不合声明：INVALID_INPUT', () => {
    expect(() => parseStateValue(counter, 'bad')).toThrow(INVALID_INPUT);
    expect(() => parseStateValue(counter, 1.5)).toThrow(INVALID_INPUT);
    expect(() => parseStateValue(recent, 'not a list')).toThrow(INVALID_INPUT);
    expect(() => parseStateValue(settings, { limit: 'many' })).toThrow('不合声明');
  });

  test('太大：值的 JSON 文本超过上限，INVALID_INPUT', () => {
    const big = defineState({ name: 'big', version: 1, schema: z.string().default('') });
    const atLimit = 'x'.repeat(1024 * 1024 - 2);
    expect(parseStateValue(big, atLimit)).toBe(atLimit);
    expect(() => parseStateValue(big, `${atLimit}x`)).toThrow('太大');
    expect(() => parseStateValue(big, `${atLimit}x`)).toThrow(INVALID_INPUT);
  });
});
