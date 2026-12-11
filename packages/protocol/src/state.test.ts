import { describe, expect, test } from 'vitest';
import { isServiceName, wireName } from './contract.ts';
import {
  isStateName,
  STATE_NAME_MAX_LENGTH,
  stateContract,
  stateNameSchema,
  stateSnapshotSchema,
  STATE_VALUE_MAX_BYTES,
  stateValueBytes,
} from './state.ts';

const REF = { plugin: 'alice.req-board', name: 'recent-folders' };

describe('状态名', () => {
  test('小写字母开头，只有小写字母、数字和短横线', () => {
    for (const name of ['recent-folders', 'a', 'x2', 'a-b-c']) {
      expect(isStateName(name)).toBe(true);
    }
    for (const name of ['', 'Upper', '2x', 'a_b', 'a/b', '../escape', 'a.b', '-a']) {
      expect(isStateName(name)).toBe(false);
    }
    // 写盘时临时文件名比正式文件名长一截，正式名太长会超掉文件系统的上限
    expect(isStateName('a'.repeat(STATE_NAME_MAX_LENGTH))).toBe(true);
    expect(isStateName('a'.repeat(STATE_NAME_MAX_LENGTH + 1))).toBe(false);
  });

  test('schema 认得出写错的，别的入参照常解析', () => {
    expect(stateNameSchema.safeParse('recent-folders').success).toBe(true);
    expect(stateNameSchema.safeParse('../escape').success).toBe(false);
    expect(stateContract.methods.get.input.parse(REF)).toEqual(REF);
    expect(
      stateContract.methods.get.input.safeParse({ plugin: 'alice.req-board', name: 'a/b' }).success,
    ).toBe(false);
  });
});

describe('state 服务', () => {
  test('内核服务的全名：线上名是 openatelier.shell/state.get、.update、.changes', () => {
    expect(isServiceName(stateContract.name)).toBe(true);
    expect(wireName(stateContract, 'get')).toBe('openatelier.shell/state.get');
    expect(wireName(stateContract, 'update')).toBe('openatelier.shell/state.update');
    expect(wireName(stateContract, 'changes')).toBe('openatelier.shell/state.changes');
  });

  test('读是 read，整份换是 safe；两边都是 { value, revision }', () => {
    expect(stateContract.methods.get.risk).toBe('read');
    expect(stateContract.methods.update.risk).toBe('safe');
    const snapshot = { value: ['a', 'b'], revision: 3 };
    expect(stateSnapshotSchema.parse(snapshot)).toEqual(snapshot);
    expect(stateContract.methods.get.output.safeParse(snapshot).success).toBe(true);
    expect(stateContract.topics.changes.snapshot.safeParse(snapshot).success).toBe(true);
    expect(stateContract.topics.changes.event.safeParse(snapshot).success).toBe(true);
    expect(stateContract.topics.changes.sequence).toBe('host');
  });

  test('update 带上值和 expectedRevision，只回新的 revision', () => {
    const input = stateContract.methods.update.input.parse({
      ...REF,
      value: 5,
      expectedRevision: 3,
    });
    expect(input).toEqual({ ...REF, value: 5, expectedRevision: 3 });
    expect(stateContract.methods.update.output.parse({ revision: 4 })).toEqual({ revision: 4 });
  });

  test('值只能是 JSON，revision 不能是负数或小数', () => {
    const input = stateContract.methods.update.input;
    expect(input.safeParse({ ...REF, value: { a: undefined }, expectedRevision: 0 }).success).toBe(
      false,
    );
    expect(input.safeParse({ ...REF, value: 1, expectedRevision: -1 }).success).toBe(false);
    expect(input.safeParse({ ...REF, value: 1, expectedRevision: 1.5 }).success).toBe(false);
    expect(stateSnapshotSchema.safeParse({ value: 1, revision: Number.NaN }).success).toBe(false);
  });
});

describe('值的大小上限', () => {
  test('按值的 JSON 文本、UTF-8 的字节数量：中文 3 个字节，表情 4 个，标点也算', () => {
    expect(stateValueBytes('abc')).toBe(5);
    expect(stateValueBytes('目录')).toBe(8);
    expect(stateValueBytes('🙂')).toBe(6);
    expect(stateValueBytes(['a', 1, null])).toBe(12);
    expect(stateValueBytes({})).toBe(2);
  });

  test('上限是 1 MiB；update 的值压着线收，超了一个字节就不收', () => {
    expect(STATE_VALUE_MAX_BYTES).toBe(1_048_576);
    const input = stateContract.methods.update.input;
    const atLimit = 'x'.repeat(STATE_VALUE_MAX_BYTES - 2);
    expect(stateValueBytes(atLimit)).toBe(STATE_VALUE_MAX_BYTES);
    expect(input.safeParse({ ...REF, value: atLimit, expectedRevision: 0 }).success).toBe(true);
    const overLimit = `${atLimit}x`;
    expect(input.safeParse({ ...REF, value: overLimit, expectedRevision: 0 }).success).toBe(false);
  });
});
