import { describe, expect, test } from 'vitest';
import {
  changeOf,
  EMPTY_BATCH,
  epochOf,
  isEmptyBatch,
  mergeBatches,
  parseStashedWrites,
  partitionOf,
  stampBatch,
  type StoredRecord,
} from './records.ts';

// 分区是界面角色名，类别、key、组都是分区主人自己的；内核只认这几个字段（需求 0281）
const BOARD = 'canvas';
const OTHER = 'sidebar';

function record(
  key: string,
  value: unknown,
  where: { readonly group?: string; readonly partition?: string } = {},
): StoredRecord {
  const { group, partition = BOARD } = where;
  return { partition, collection: 'items', key, value, ...(group === undefined ? {} : { group }) };
}

describe('一批改动', () => {
  test('同一条记录后写的算数；删掉再写回来的算写回来', () => {
    const merged = mergeBatches([
      {
        ...EMPTY_BATCH,
        put: [record('a', '旧')],
        delete: [{ partition: BOARD, collection: 'items', key: 'b' }],
      },
      { ...EMPTY_BATCH, put: [record('a', '新'), record('b', '回来了')] },
    ]);
    expect(merged.put).toEqual([record('a', '新'), record('b', '回来了')]);
    expect(merged.delete).toEqual([]);
  });

  test('先写后删的不再写：按组删掉的组里先前要写的也去掉，别的组、别的分区不受影响', () => {
    const merged = mergeBatches([
      {
        ...EMPTY_BATCH,
        put: [
          record('a', '要删的', { group: 'g1' }),
          record('b', '别的组', { group: 'g2' }),
          record('c', '别的分区', { group: 'g1', partition: OTHER }),
        ],
      },
      { ...EMPTY_BATCH, deleteGroups: [{ partition: BOARD, collection: 'items', group: 'g1' }] },
    ]);
    expect(merged.put).toEqual([
      record('b', '别的组', { group: 'g2' }),
      record('c', '别的分区', { group: 'g1', partition: OTHER }),
    ]);
    expect(merged.deleteGroups).toEqual([{ partition: BOARD, collection: 'items', group: 'g1' }]);
  });

  test('meta 取后写的；隔离记录都留着', () => {
    const quarantine = {
      partition: BOARD,
      collection: 'items',
      key: 'a',
      raw: 1,
      reason: '坏了',
      at: 'now',
      appVersion: '1',
    };
    const merged = mergeBatches([
      { ...EMPTY_BATCH, meta: { editorEpoch: 1 }, quarantine: [quarantine] },
      { ...EMPTY_BATCH, meta: { editorEpoch: 2 }, quarantine: [quarantine] },
    ]);
    expect(merged.meta).toEqual({ editorEpoch: 2 });
    expect(merged.quarantine).toHaveLength(2);
  });

  test('空的一批什么都不写；广播的改动带上分区、类别、key 和组，meta 不算', () => {
    expect(isEmptyBatch(EMPTY_BATCH)).toBe(true);
    const batch = {
      ...EMPTY_BATCH,
      meta: { editorEpoch: 3 },
      put: [record('a', 1, { group: 'g1' })],
      delete: [{ partition: OTHER, collection: 'items', key: 'b' }],
      deleteGroups: [{ partition: BOARD, collection: 'items', group: 'g2' }],
    };
    expect(isEmptyBatch(batch)).toBe(false);
    expect(changeOf(batch)).toEqual({
      touched: [
        { partition: BOARD, collection: 'items', key: 'a', group: 'g1' },
        { partition: OTHER, collection: 'items', key: 'b' },
        { partition: BOARD, collection: 'items', group: 'g2' },
      ],
    });
  });

  test('暂存的改动读回来：存成 JSON 时丢掉的 meta 补成 undefined；认不出来的返回 undefined', () => {
    const stashed = { epoch: 4, batch: { ...EMPTY_BATCH, put: [record('a', { text: '暂存' })] } };
    const parsed = parseStashedWrites(JSON.parse(JSON.stringify(stashed)));
    expect(parsed).toEqual(stashed);
    expect(parsed?.batch.meta).toBeUndefined();
    expect(parseStashedWrites({ epoch: 'x' })).toBeUndefined();
    expect(parseStashedWrites(null)).toBeUndefined();
  });
});

describe('分区', () => {
  test('只读出这个分区的，按类别分好；两个分区互不相见', () => {
    const snapshot = {
      meta: { editorEpoch: 1 },
      records: [
        record('a', 1, { group: 'g1' }),
        record('b', 2),
        record('c', 3, { partition: OTHER }),
      ],
    };
    expect(partitionOf(snapshot, BOARD)).toEqual({
      items: [
        { key: 'a', group: 'g1', value: 1 },
        { key: 'b', group: undefined, value: 2 },
      ],
    });
    expect(partitionOf(snapshot, OTHER)).toEqual({
      items: [{ key: 'c', group: undefined, value: 3 }],
    });
    expect(partitionOf(snapshot, 'settings')).toEqual({});
  });

  test('分区的一批由内核填上分区名、隔离的时间和程序版本', () => {
    const stamped = stampBatch(
      BOARD,
      {
        put: [{ collection: 'items', key: 'a', group: 'g1', value: 1 }],
        delete: [{ collection: 'items', key: 'b' }],
        deleteGroups: [{ collection: 'items', group: 'g2' }],
        quarantine: [{ collection: 'items', key: 'b', raw: 'x', reason: '坏了' }],
      },
      { now: '2026-12-12T00:00:00.000Z', appVersion: '1.2.3' },
    );
    expect(stamped).toEqual({
      meta: undefined,
      put: [record('a', 1, { group: 'g1' })],
      delete: [{ partition: BOARD, collection: 'items', key: 'b' }],
      deleteGroups: [{ partition: BOARD, collection: 'items', group: 'g2' }],
      quarantine: [
        {
          partition: BOARD,
          collection: 'items',
          key: 'b',
          raw: 'x',
          reason: '坏了',
          at: '2026-12-12T00:00:00.000Z',
          appVersion: '1.2.3',
        },
      ],
    });
  });

  test('写入权编号：meta 认不出来当 0', () => {
    expect(epochOf({ editorEpoch: 7 })).toBe(7);
    expect(epochOf(undefined)).toBe(0);
    expect(epochOf({ editorEpoch: -1 })).toBe(0);
  });
});
