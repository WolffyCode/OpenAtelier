import { describe, expect, test, vi } from 'vitest';
import {
  createMemoryLockHub,
  createMemoryPage,
  createMemoryStorageHub,
  type MemoryPage,
} from './memory-platform.ts';
import { EMPTY_BATCH, EMPTY_PARTITION_BATCH, type PartitionSnapshot } from './records.ts';
import { StorageSession, type PartitionChange } from './storage-session.ts';

// 内核的存储会话（需求 0281）：编辑锁、写入权编号、暂存、按分区读写；记录是什么意思由分区的主人定
const TICKS = 30;
const LOG = { warn: () => undefined, error: () => undefined };

async function settle(): Promise<void> {
  for (let tick = 0; tick < TICKS; tick += 1) {
    await Promise.resolve();
  }
}

function createShared() {
  return { storage: createMemoryStorageHub(), locks: createMemoryLockHub() };
}

function open(page: MemoryPage): Promise<StorageSession> {
  return StorageSession.open({ platform: page.platform, appVersion: '1.2.3', log: LOG });
}

// 主人的修复：读到什么都回出来，另写一条「修过了」
function repairWithMark(snapshot: PartitionSnapshot) {
  return {
    batch: {
      ...EMPTY_PARTITION_BATCH,
      put: [{ collection: 'items', key: 'repaired', value: true }],
    },
    result: snapshot,
  };
}

describe('抢编辑权', () => {
  test('拿到锁：写入权编号加一写进 meta，状态是能编辑；没申请过长期保存就申请一次、记进 meta', async () => {
    const shared = createShared();
    shared.storage.seed({ meta: { editorEpoch: 6 } });
    const session = await open(createMemoryPage(shared));
    await settle();
    expect(session.getStatus()).toEqual({ mode: 'editing', problem: null });
    expect(shared.storage.read().meta).toEqual({ editorEpoch: 7, isPersistenceGranted: true });
  });

  test('暂存的改动：中间没人编辑过（编号没变）才补回去', async () => {
    const shared = createShared();
    shared.storage.seed({ meta: { editorEpoch: 6 } });
    const put = [{ partition: 'canvas', collection: 'items', key: 'a', value: '暂存的' }];
    const fresh = createMemoryPage(shared);
    const storage =
      fresh.platform.storage.status === 'ready' ? fresh.platform.storage.storage : undefined;
    storage?.stash({ epoch: 6, batch: { ...EMPTY_BATCH, put } });
    await open(fresh);
    expect(shared.storage.read().records).toEqual(put);
    expect(storage?.readStash()).toBeUndefined();

    const other = createShared();
    other.storage.seed({ meta: { editorEpoch: 6 } });
    const stale = createMemoryPage(other);
    const staleStorage =
      stale.platform.storage.status === 'ready' ? stale.platform.storage.storage : undefined;
    staleStorage?.stash({ epoch: 5, batch: { ...EMPTY_BATCH, put } });
    await open(stale);
    expect(other.storage.read().records).toEqual([]);
  });

  test('锁被别的页面拿着：只读；那边放掉锁以后拿到编辑权，分区收到「整个重读」', async () => {
    const shared = createShared();
    const first = await open(createMemoryPage(shared));
    const second = await open(createMemoryPage(shared));
    expect(second.getStatus()).toEqual({ mode: 'read-only', reason: 'other-tab' });
    const changes: PartitionChange[] = [];
    second.partition('canvas').onReload((change) => changes.push(change));
    first.close();
    await settle();
    expect(second.getStatus()).toEqual({ mode: 'editing', problem: null });
    expect(changes).toEqual([{ kind: 'all' }]);
  });
});

describe('分区', () => {
  test('能编辑时读的同时把修复写回去；只读时照样读、修复不写', async () => {
    const shared = createShared();
    shared.storage.seed({
      records: [{ partition: 'canvas', collection: 'items', key: 'a', value: 1 }],
    });
    const editor = await open(createMemoryPage(shared));
    const reader = await open(createMemoryPage(shared));
    expect(await reader.partition('canvas').load(repairWithMark)).toEqual({
      items: [{ key: 'a', group: undefined, value: 1 }],
    });
    expect(shared.storage.read().records).toHaveLength(1);
    await editor.partition('canvas').load(repairWithMark);
    expect(shared.storage.read().records.map(({ key }) => key)).toEqual(['a', 'repaired']);
  });

  test('写的经写入队列、填上分区名；只读时丢掉；同一个名字回同一个分区', async () => {
    const shared = createShared();
    const page = createMemoryPage(shared);
    const editor = await open(page);
    expect(editor.partition('canvas')).toBe(editor.partition('canvas'));
    editor.partition('canvas').write({
      ...EMPTY_PARTITION_BATCH,
      put: [{ collection: 'items', key: 'a', group: 'g', value: 1 }],
    });
    await editor.flush();
    expect(shared.storage.read().records).toEqual([
      { partition: 'canvas', collection: 'items', key: 'a', group: 'g', value: 1 },
    ]);
    const reader = await open(createMemoryPage(shared));
    reader.partition('canvas').write({
      ...EMPTY_PARTITION_BATCH,
      put: [{ collection: 'items', key: 'b', value: 2 }],
    });
    await reader.flush();
    expect(shared.storage.read().records).toHaveLength(1);
  });

  test('别的窗口写了：只读的窗口只叫动到的分区重读，带上动到的记录', async () => {
    const shared = createShared();
    const editor = await open(createMemoryPage(shared));
    const reader = await open(createMemoryPage(shared));
    const canvasChanges: PartitionChange[] = [];
    const sidebarChanges: PartitionChange[] = [];
    reader.partition('canvas').onReload((change) => canvasChanges.push(change));
    reader.partition('sidebar').onReload((change) => sidebarChanges.push(change));
    editor.partition('canvas').write({
      ...EMPTY_PARTITION_BATCH,
      put: [{ collection: 'items', key: 'a', group: 'g', value: 1 }],
      deleteGroups: [{ collection: 'items', group: 'h' }],
    });
    await editor.flush();
    await settle();
    expect(canvasChanges).toEqual([
      {
        kind: 'records',
        touched: [
          { collection: 'items', key: 'a', group: 'g' },
          { collection: 'items', key: undefined, group: 'h' },
        ],
      },
    ]);
    expect(sidebarChanges).toEqual([]);
  });

  test('页面隐藏时先叫各分区的主人把攒着的交上来，再写掉', async () => {
    const shared = createShared();
    const page = createMemoryPage(shared);
    const session = await open(page);
    const partition = session.partition('canvas');
    const handOver = vi.fn<() => Promise<void>>(() => {
      partition.write({
        ...EMPTY_PARTITION_BATCH,
        put: [{ collection: 'items', key: 'late', value: 1 }],
      });
      return Promise.resolve();
    });
    partition.onFlush(handOver);
    page.lifecycle.hide();
    await settle();
    expect(handOver).toHaveBeenCalledOnce();
    expect(shared.storage.read().records.map(({ key }) => key)).toEqual(['late']);
  });

  test('存储用不了：只读，分区照样读到空的', async () => {
    const page = createMemoryPage();
    const session = await StorageSession.open({
      platform: { ...page.platform, storage: { status: 'unavailable', error: new Error('禁了') } },
      appVersion: '1.2.3',
      log: LOG,
    });
    expect(session.getStatus()).toEqual({ mode: 'read-only', reason: 'unavailable' });
    expect(
      await session
        .partition('canvas')
        .load((snapshot) => ({ batch: EMPTY_PARTITION_BATCH, result: snapshot })),
    ).toEqual({});
  });
});
