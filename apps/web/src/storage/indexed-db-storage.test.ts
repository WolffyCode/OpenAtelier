import { createCanvasId, createTabId } from '@openatelier/sdk';
import {
  RECORDS_BY_GROUP,
  STORE_NAMES,
  StorageWriteError,
  WORKBENCH_STORAGE_VERSION,
  type CanvasRecord,
  type MetaRecord,
  type QuarantineRecord,
  type StashedWrites,
  type StorageChange,
  type StorageOpening,
  type StorageUpdate,
  type StoredRecord,
  type StoredSnapshot,
  type TabStateRecord,
  type WorkbenchStorage,
  type WriteBatch,
} from '@openatelier/client-core';
import type { CanvasId } from '@openatelier/sdk';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { requestResult } from './idb-requests.ts';
import { openIndexedDbStorage } from './indexed-db-storage.ts';

const NOTE_COMPONENT = 'alice.req-board/note';
// 版本对不上的用例在程序现在要的版本上再加一版，程序以后加了版本也照样成立
const VERSION = WORKBENCH_STORAGE_VERSION;
const NEXT_VERSION = VERSION + 1;

const databaseNames = new Set<string>();
const rawConnections = new Set<IDBDatabase>();
const stashKeys = new Set<string>();
let databaseCount = 0;

// 每个用例一个自己的数据库，用完删掉
function newDatabaseName(label: string): string {
  databaseCount += 1;
  const name = `openatelier-storage-test-${label}-${databaseCount}-${Date.now()}`;
  databaseNames.add(name);
  return name;
}

function newStashKey(databaseName: string): string {
  const key = `${databaseName}:test-stash`;
  stashKeys.add(key);
  return key;
}

// 绕过被测的实现直接开库：核对存储里的真实内容，或者扮演一个不处理 versionchange 的旧页面
function openRaw(name: string, version?: number): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(name, version);
    request.addEventListener('success', () => {
      rawConnections.add(request.result);
      resolve(request.result);
    });
    request.addEventListener('error', () => reject(request.error));
  });
}

// 存储那一层只认分区、类别、key 和组（需求 0281）；这里拿画布那样的两类记录来测，页签内容按画布记组
const PARTITION = 'canvas';
const CANVASES = 'canvases';
const TAB_STATES = 'tabStates';

function valuesIn(records: readonly unknown[], collection: string): unknown[] {
  return records.flatMap((record) =>
    typeof record === 'object' &&
    record !== null &&
    Reflect.get(record, 'collection') === collection
      ? [Reflect.get(record, 'value')]
      : [],
  );
}

/** 库里此刻的真实内容：版本号、三张表的全部记录，另把两类记录的值单拎出来。 */
async function rawContents(name: string) {
  const database = await openRaw(name);
  try {
    const transaction = database.transaction(Object.values(STORE_NAMES), 'readonly');
    const readAll = (store: string): Promise<unknown[]> =>
      requestResult(transaction.objectStore(store).getAll());
    const [meta, records, quarantine] = await Promise.all([
      readAll(STORE_NAMES.meta),
      readAll(STORE_NAMES.records),
      readAll(STORE_NAMES.quarantine),
    ]);
    return {
      version: database.version,
      meta,
      quarantine,
      canvases: valuesIn(records, CANVASES),
      tabStates: valuesIn(records, TAB_STATES),
    };
  } finally {
    database.close();
  }
}

/** 读出来的快照按两类摆好，跟写进去的对得上。 */
function tablesOf(snapshot: StoredSnapshot) {
  const entries = (collection: string) =>
    snapshot.records
      .filter((record) => record.collection === collection)
      .map(({ key, value }) => ({ key, value }));
  return { meta: snapshot.meta, canvases: entries(CANVASES), tabStates: entries(TAB_STATES) };
}

function deleteDatabase(name: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.deleteDatabase(name);
    request.addEventListener('success', () => resolve());
    request.addEventListener('error', () => reject(request.error));
  });
}

afterEach(async () => {
  rawConnections.forEach((connection) => connection.close());
  rawConnections.clear();
  stashKeys.forEach((key) => sessionStorage.removeItem(key));
  stashKeys.clear();
  // 被测的连接收到删库的 versionchange 会自己关掉，删库不会被挡住
  await Promise.all([...databaseNames].map(deleteDatabase));
  databaseNames.clear();
});

function openedStorage(opening: StorageOpening): WorkbenchStorage {
  if (opening.status !== 'ready') {
    throw new Error(`数据库没打开：${opening.status}`);
  }
  return opening.storage;
}

async function openReady(name: string, version = VERSION): Promise<WorkbenchStorage> {
  return openedStorage(await openIndexedDbStorage({ name, version }));
}

function canvasOf(name: string): CanvasRecord {
  return {
    id: createCanvasId(),
    name,
    icon: 'square',
    camera: { x: 0, y: 0, zoom: 1 },
    cards: [],
    groupCards: {},
  };
}

function tabStateOf(canvasId: CanvasId, text: string): TabStateRecord {
  return {
    tabId: createTabId(),
    canvasId,
    component: NOTE_COMPONENT,
    version: 1,
    state: { draft: text, saved: text },
  };
}

function metaOf(editorEpoch: number): MetaRecord {
  return { editorEpoch };
}

function canvasRecordOf(canvas: CanvasRecord): StoredRecord {
  return { partition: PARTITION, collection: CANVASES, key: canvas.id, value: canvas };
}

function tabRecordOf(tabState: TabStateRecord): StoredRecord {
  return {
    partition: PARTITION,
    collection: TAB_STATES,
    key: tabState.tabId,
    group: tabState.canvasId,
    value: tabState,
  };
}

/** 按画布那样写一批：画布、页签内容两类，删画布时按组删它的页签内容。 */
interface TestChanges {
  readonly meta?: MetaRecord;
  readonly putCanvases?: readonly CanvasRecord[];
  readonly deleteCanvases?: readonly string[];
  readonly putTabStates?: readonly TabStateRecord[];
  readonly deleteTabStates?: readonly string[];
  readonly deleteTabStatesOfCanvases?: readonly string[];
  readonly quarantine?: readonly QuarantineRecord[];
}

function batchOf(changes: TestChanges): WriteBatch {
  return {
    meta: changes.meta,
    put: [
      ...(changes.putCanvases ?? []).map(canvasRecordOf),
      ...(changes.putTabStates ?? []).map(tabRecordOf),
    ],
    delete: [
      ...(changes.deleteCanvases ?? []).map((key) => ({
        partition: PARTITION,
        collection: CANVASES,
        key,
      })),
      ...(changes.deleteTabStates ?? []).map((key) => ({
        partition: PARTITION,
        collection: TAB_STATES,
        key,
      })),
    ],
    deleteGroups: (changes.deleteTabStatesOfCanvases ?? []).map((group) => ({
      partition: PARTITION,
      collection: TAB_STATES,
      group,
    })),
    quarantine: changes.quarantine ?? [],
  };
}

const QUARANTINED: QuarantineRecord = {
  partition: PARTITION,
  collection: TAB_STATES,
  key: 'tab_broken',
  raw: { unexpected: [1, 2, 3] },
  reason: '测试放进来的坏数据',
  at: '2026-12-04T00:00:00.000Z',
  appVersion: '0.0.0-test',
};

/** 开一个新库，写进一张画布、它的一个页签内容和 meta（写入权编号 1）。 */
async function seededStorage(label: string) {
  const name = newDatabaseName(label);
  const storage = await openReady(name);
  const canvas = canvasOf('画布 1');
  const tabState = tabStateOf(canvas.id, '便签');
  const meta = metaOf(1);
  // 新库里还没有 meta，写入权编号按 0 算
  await storage.write(batchOf({ meta, putCanvases: [canvas], putTabStates: [tabState] }), 0);
  return { name, storage, canvas, tabState, meta };
}

describe('IndexedDB 存储：读写', () => {
  test('新库建好三张表和按组查记录的索引，读出来什么都没有', async () => {
    const name = newDatabaseName('create');
    const storage = await openReady(name);
    await expect(storage.read().then(tablesOf)).resolves.toEqual({
      meta: undefined,
      canvases: [],
      tabStates: [],
    });
    const database = await openRaw(name);
    const transaction = database.transaction(Object.values(STORE_NAMES), 'readonly');
    const records = transaction.objectStore(STORE_NAMES.records);
    expect(database.version).toBe(VERSION);
    expect([...database.objectStoreNames].toSorted()).toEqual(
      Object.values(STORE_NAMES).toSorted(),
    );
    expect(records.keyPath).toEqual(['partition', 'collection', 'key']);
    expect(records.index(RECORDS_BY_GROUP).keyPath).toEqual(['partition', 'collection', 'group']);
    expect(transaction.objectStore(STORE_NAMES.quarantine).autoIncrement).toBe(true);
  });

  test('写进去的一批原样读回来，隔离记录进了隔离表', async () => {
    const name = newDatabaseName('round-trip');
    const storage = await openReady(name);
    const canvas = canvasOf('画布 1');
    const tabState: TabStateRecord = {
      ...tabStateOf(canvas.id, ''),
      state: { draft: '草稿', saved: '', nested: { list: [1, 2], isPinned: true } },
    };
    const meta = metaOf(1);
    await storage.write(
      batchOf({ meta, putCanvases: [canvas], putTabStates: [tabState], quarantine: [QUARANTINED] }),
      0,
    );
    await expect(storage.read().then(tablesOf)).resolves.toEqual({
      meta,
      canvases: [{ key: canvas.id, value: canvas }],
      tabStates: [{ key: tabState.tabId, value: tabState }],
    });
    await expect(rawContents(name)).resolves.toMatchObject({
      meta: [meta],
      quarantine: [QUARANTINED],
    });
  });

  test('同一批里先删后写：删掉又写回来的画布，留下写回来的那份', async () => {
    const { name, storage, canvas, meta } = await seededStorage('delete-then-put');
    const renamed = { ...canvas, name: '改过名的画布' };
    await storage.write(
      batchOf({ deleteCanvases: [canvas.id], putCanvases: [renamed] }),
      meta.editorEpoch,
    );
    expect((await rawContents(name)).canvases).toEqual([renamed]);
  });

  test('写入权编号对不上：报 editor-changed，整批一条都没写进去；编号对上了才写', async () => {
    const { name, storage, tabState, meta } = await seededStorage('epoch');
    const before = await rawContents(name);
    const added = canvasOf('画布 2');
    const batch = batchOf({
      meta: metaOf(meta.editorEpoch),
      putCanvases: [added],
      putTabStates: [tabStateOf(added.id, '新页签')],
      deleteTabStates: [tabState.tabId],
      quarantine: [QUARANTINED],
    });
    const staleWrite = storage.write(batch, meta.editorEpoch - 1);
    await expect(staleWrite).rejects.toBeInstanceOf(StorageWriteError);
    await expect(staleWrite).rejects.toMatchObject({ kind: 'editor-changed' });
    await expect(rawContents(name)).resolves.toEqual(before);

    await storage.write(batch, meta.editorEpoch);
    const after = await rawContents(name);
    expect(after.canvases).toHaveLength(2);
    expect(after.quarantine).toEqual([QUARANTINED]);
  });

  test('删画布时按组删掉它的所有页签内容，别的画布的不动', async () => {
    const name = newDatabaseName('delete-canvas');
    const storage = await openReady(name);
    const removed = canvasOf('要删的画布');
    const kept = canvasOf('留下的画布');
    const keptTab = tabStateOf(kept.id, '留下');
    await storage.write(
      batchOf({
        meta: metaOf(1),
        putCanvases: [removed, kept],
        putTabStates: [tabStateOf(removed.id, '一'), tabStateOf(removed.id, '二'), keptTab],
      }),
      0,
    );
    await storage.write(
      batchOf({
        meta: metaOf(1),
        deleteCanvases: [removed.id],
        deleteTabStatesOfCanvases: [removed.id],
      }),
      1,
    );
    const after = await rawContents(name);
    expect(after.canvases).toEqual([kept]);
    expect(after.tabStates).toEqual([keptTab]);
  });
});

describe('IndexedDB 存储：update', () => {
  test('在一个事务里读到当前内容、写进算出来的一批，交回结果', async () => {
    const { name, storage, canvas, tabState, meta } = await seededStorage('update');
    const claimed = { ...meta, editorEpoch: meta.editorEpoch + 1 };
    const decide = vi.fn<StorageUpdate<number>>((snapshot) => ({
      batch: batchOf({ meta: claimed }),
      result: tablesOf(snapshot).canvases.length,
    }));
    await expect(storage.update(decide, meta.editorEpoch)).resolves.toBe(1);
    expect(decide).toHaveBeenCalledOnce();
    const seen = decide.mock.calls[0]?.[0];
    expect(seen === undefined ? undefined : tablesOf(seen)).toEqual({
      meta,
      canvases: [{ key: canvas.id, value: canvas }],
      tabStates: [{ key: tabState.tabId, value: tabState }],
    });
    expect((await rawContents(name)).meta).toEqual([claimed]);
  });

  test('给了编号但对不上：不调 decide、什么都不写；不给编号就不核对', async () => {
    const { name, storage, meta } = await seededStorage('update-epoch');
    const added = canvasOf('画布 2');
    const decide = vi.fn<StorageUpdate<string>>(() => ({
      batch: batchOf({ putCanvases: [added] }),
      result: 'written',
    }));
    await expect(storage.update(decide, meta.editorEpoch + 1)).rejects.toMatchObject({
      kind: 'editor-changed',
    });
    expect(decide).not.toHaveBeenCalled();
    expect((await rawContents(name)).canvases).toHaveLength(1);

    await expect(storage.update(decide)).resolves.toBe('written');
    expect((await rawContents(name)).canvases).toHaveLength(2);
  });

  test('decide 抛错：什么都没写，错误原样抛出', async () => {
    const { name, storage, meta } = await seededStorage('update-throws');
    const before = await rawContents(name);
    const failure = new Error('算不出要写什么');
    const decide = (): never => {
      throw failure;
    };
    await expect(storage.update(decide, meta.editorEpoch)).rejects.toBe(failure);
    await expect(rawContents(name)).resolves.toEqual(before);
  });
});

describe('IndexedDB 存储：连接之间', () => {
  test('一个连接写成功后另一个连接收到改了哪些画布；写失败不广播，写的那个自己也收不到', async () => {
    const { name, storage: writer, meta } = await seededStorage('broadcast');
    const reader = await openReady(name);
    const received: StorageChange[] = [];
    const echoed: StorageChange[] = [];
    reader.onChange((change) => received.push(change));
    writer.onChange((change) => echoed.push(change));
    const added = canvasOf('画布 2');
    const batch = batchOf({
      meta: metaOf(meta.editorEpoch),
      putCanvases: [added],
      putTabStates: [tabStateOf(added.id, '新页签')],
    });
    await expect(writer.write(batch, meta.editorEpoch + 1)).rejects.toMatchObject({
      kind: 'editor-changed',
    });
    await writer.write(batch, meta.editorEpoch);
    await vi.waitFor(() => expect(received).toHaveLength(1));
    expect(received).toEqual([
      {
        touched: [
          { partition: PARTITION, collection: CANVASES, key: added.id },
          {
            partition: PARTITION,
            collection: TAB_STATES,
            key: expect.any(String),
            group: added.id,
          },
        ],
      },
    ]);
    expect(echoed).toEqual([]);
  });

  test('别的页面要升级数据库：连接关掉并通知 version-change，之后再写报连接断了', async () => {
    const { name, storage, meta } = await seededStorage('version-change');
    const reasons: string[] = [];
    storage.onClosed((reason) => reasons.push(reason));
    // 开得成，说明这边收到 versionchange 真的关掉了连接，没有挡住升级
    await openRaw(name, NEXT_VERSION);
    expect(reasons).toEqual(['version-change']);
    const write = storage.write(batchOf({ meta }), meta.editorEpoch);
    await expect(write).rejects.toBeInstanceOf(StorageWriteError);
    await expect(write).rejects.toMatchObject({ kind: 'connection-lost' });
  });

  test('reopen 关掉旧连接、开一个新的，之后照常读写', async () => {
    const { name, storage, meta } = await seededStorage('reopen');
    await storage.reopen();
    await storage.write(batchOf({ putCanvases: [canvasOf('画布 2')] }), meta.editorEpoch);
    expect((await rawContents(name)).canvases).toHaveLength(2);
    await expect(storage.read()).resolves.toMatchObject({ meta });
  });
});

describe('IndexedDB 存储：版本对不上', () => {
  const EMPTY = { meta: [], canvases: [], tabStates: [], quarantine: [] };

  test('库的版本比程序要的新：整个库删掉重建，读出来什么都没有，版本是程序要的', async () => {
    const { name } = await seededStorage('newer');
    (await openRaw(name, NEXT_VERSION)).close();
    const storage = await openReady(name);
    await expect(storage.read().then(tablesOf)).resolves.toEqual({
      meta: undefined,
      canvases: [],
      tabStates: [],
    });
    await expect(rawContents(name)).resolves.toEqual({ version: VERSION, ...EMPTY });
  });

  test('库比程序要的旧：整个库删掉重建，不迁移；旧连接收到 version-change', async () => {
    const { name, storage: old } = await seededStorage('older');
    const reasons: string[] = [];
    old.onClosed((reason) => reasons.push(reason));
    const storage = await openReady(name, NEXT_VERSION);
    await expect(storage.read().then(tablesOf)).resolves.toEqual({
      meta: undefined,
      canvases: [],
      tabStates: [],
    });
    await expect(rawContents(name)).resolves.toEqual({ version: NEXT_VERSION, ...EMPTY });
    expect(reasons).toEqual(['version-change']);
  });

  test('要删库时别的连接不肯关：打开成 blocked，onBlocked 被调', async () => {
    const { name } = await seededStorage('blocked');
    // 不处理 versionchange 的连接一直开着，挡住删库；用例结束时关掉
    await openRaw(name);
    const onBlocked = vi.fn<() => void>();
    const opening = await openIndexedDbStorage({ name, version: NEXT_VERSION, onBlocked });
    expect(opening.status).toBe('blocked');
    expect(onBlocked).toHaveBeenCalledOnce();
  });
});

describe('IndexedDB 存储：暂存没写进去的改动', () => {
  test('暂存的改动原样读回来，后一次覆盖前一次，清掉以后读成 undefined', async () => {
    const name = newDatabaseName('stash');
    const stashKey = newStashKey(name);
    const opening = await openIndexedDbStorage({ name, version: VERSION, stashKey });
    const storage = openedStorage(opening);
    const canvas = canvasOf('没写进去的画布');
    const first: StashedWrites = {
      epoch: 4,
      batch: batchOf({
        meta: metaOf(4),
        putCanvases: [canvas],
        putTabStates: [tabStateOf(canvas.id, '草稿')],
        deleteTabStates: [createTabId()],
        quarantine: [QUARANTINED],
      }),
    };
    const second: StashedWrites = { epoch: 4, batch: batchOf({ deleteCanvases: [canvas.id] }) };
    expect(storage.readStash()).toBeUndefined();
    storage.stash(first);
    expect(sessionStorage.getItem(stashKey)).not.toBeNull();
    expect(storage.readStash()).toEqual(first);
    storage.stash(second);
    expect(storage.readStash()).toEqual(second);
    storage.clearStash();
    expect(sessionStorage.getItem(stashKey)).toBeNull();
    expect(storage.readStash()).toBeUndefined();
  });

  test('暂存的内容坏了（不是 JSON，或者结构认不出来）：读成 undefined', async () => {
    const name = newDatabaseName('bad-stash');
    const stashKey = newStashKey(name);
    const opening = await openIndexedDbStorage({ name, version: VERSION, stashKey });
    const storage = openedStorage(opening);
    sessionStorage.setItem(stashKey, '{不是 JSON');
    expect(storage.readStash()).toBeUndefined();
    sessionStorage.setItem(stashKey, JSON.stringify({ epoch: -1, batch: { putCanvases: 'x' } }));
    expect(storage.readStash()).toBeUndefined();
  });

  test('申请长期保存：浏览器批不批都给一个真假值，不报错', async () => {
    const storage = await openReady(newDatabaseName('persist'));
    expect(typeof (await storage.requestPersistence())).toBe('boolean');
  });
});
