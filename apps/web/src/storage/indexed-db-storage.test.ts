import {
  createCanvasId,
  createTabId,
  STORE_NAMES,
  StorageWriteError,
  TAB_STATES_BY_CANVAS,
  WORKBENCH_STORAGE_SCHEMA,
  type CanvasRecord,
  type MetaRecord,
  type QuarantineRecord,
  type StashedWrites,
  type StorageChange,
  type StorageMigration,
  type StorageOpening,
  type StorageSchema,
  type StoredRecords,
  type StorageUpdate,
  type TabStateRecord,
  type WorkbenchStorage,
  type WriteBatch,
} from '@openatelier/client-core';
import type { CanvasId } from '@openatelier/sdk';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { requestResult } from './idb-requests.ts';
import { openIndexedDbStorage } from './indexed-db-storage.ts';

const NOTE_COMPONENT = 'alice.req-board/note';
// 升级用例在程序现在要的版本上再加一版，程序以后加了版本也照样成立
const BASE_SCHEMA = WORKBENCH_STORAGE_SCHEMA;
const NEXT_VERSION = BASE_SCHEMA.version + 1;
const MIGRATED_SUFFIX = '（迁移过）';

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

/** 库里此刻的真实内容：版本号和四张表的全部记录。 */
async function rawContents(name: string) {
  const database = await openRaw(name);
  try {
    const transaction = database.transaction(Object.values(STORE_NAMES), 'readonly');
    const readAll = (store: string): Promise<unknown[]> =>
      requestResult(transaction.objectStore(store).getAll());
    const [meta, canvases, tabStates, quarantine] = await Promise.all([
      readAll(STORE_NAMES.meta),
      readAll(STORE_NAMES.canvases),
      readAll(STORE_NAMES.tabStates),
      readAll(STORE_NAMES.quarantine),
    ]);
    return { version: database.version, meta, canvases, tabStates, quarantine };
  } finally {
    database.close();
  }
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

function openedStorage(opening: StorageOpening, expected: 'ready' | 'newer'): WorkbenchStorage {
  if (opening.status !== 'ready' && opening.status !== 'newer') {
    throw new Error(`数据库没打开：${opening.status}`);
  }
  if (opening.status !== expected) {
    throw new Error(`期望打开成 ${expected}，实际是 ${opening.status}`);
  }
  return opening.storage;
}

async function openReady(name: string): Promise<WorkbenchStorage> {
  return openedStorage(await openIndexedDbStorage({ name, schema: BASE_SCHEMA }), 'ready');
}

function canvasOf(name: string): CanvasRecord {
  return { id: createCanvasId(), name, icon: 'square', scrollCol: 0, cards: [] };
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

function metaOf(canvases: readonly CanvasRecord[], editorEpoch: number): MetaRecord {
  return {
    activeCanvasId: canvases[0]?.id ?? null,
    canvasOrder: canvases.map((canvas) => canvas.id),
    editorEpoch,
  };
}

function batchOf(changes: Partial<WriteBatch>): WriteBatch {
  return {
    meta: undefined,
    putCanvases: [],
    deleteCanvases: [],
    putTabStates: [],
    deleteTabStates: [],
    deleteTabStatesOfCanvases: [],
    quarantine: [],
    ...changes,
  };
}

const QUARANTINED: QuarantineRecord = {
  store: 'tabStates',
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
  const meta = metaOf([canvas], 1);
  // 新库里还没有 meta，写入权编号按 0 算
  await storage.write(batchOf({ meta, putCanvases: [canvas], putTabStates: [tabState] }), 0);
  return { name, storage, canvas, tabState, meta };
}

function nextSchemaWith(migrate: StorageMigration['migrate']): StorageSchema {
  return {
    version: NEXT_VERSION,
    migrations: [...BASE_SCHEMA.migrations, { toVersion: NEXT_VERSION, migrate }],
  };
}

// 测试用的下一版迁移：每张画布的名字后面加一个记号
function renameCanvases(records: StoredRecords): StoredRecords {
  const renamed = records.canvases.map((canvas) => {
    if (typeof canvas !== 'object' || canvas === null || !('name' in canvas)) {
      return canvas;
    }
    return { ...canvas, name: `${String(canvas.name)}${MIGRATED_SUFFIX}` };
  });
  return { ...records, canvases: renamed };
}

describe('IndexedDB 存储：读写', () => {
  test('新库建好四张表和按画布查页签内容的索引，读出来什么都没有', async () => {
    const name = newDatabaseName('create');
    const storage = await openReady(name);
    await expect(storage.read()).resolves.toEqual({ meta: undefined, canvases: [], tabStates: [] });
    const database = await openRaw(name);
    const transaction = database.transaction(Object.values(STORE_NAMES), 'readonly');
    const tabStates = transaction.objectStore(STORE_NAMES.tabStates);
    expect(database.version).toBe(BASE_SCHEMA.version);
    expect([...database.objectStoreNames].toSorted()).toEqual(
      Object.values(STORE_NAMES).toSorted(),
    );
    expect(transaction.objectStore(STORE_NAMES.canvases).keyPath).toBe('id');
    expect(tabStates.keyPath).toBe('tabId');
    expect(tabStates.index(TAB_STATES_BY_CANVAS).keyPath).toBe('canvasId');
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
    const meta = metaOf([canvas], 1);
    await storage.write(
      batchOf({ meta, putCanvases: [canvas], putTabStates: [tabState], quarantine: [QUARANTINED] }),
      0,
    );
    await expect(storage.read()).resolves.toEqual({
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
    const { name, storage, canvas, tabState, meta } = await seededStorage('epoch');
    const before = await rawContents(name);
    const added = canvasOf('画布 2');
    const batch = batchOf({
      meta: metaOf([canvas, added], meta.editorEpoch),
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

  test('删画布时按 canvasId 索引删掉它的所有页签内容，别的画布的不动', async () => {
    const name = newDatabaseName('delete-canvas');
    const storage = await openReady(name);
    const removed = canvasOf('要删的画布');
    const kept = canvasOf('留下的画布');
    const keptTab = tabStateOf(kept.id, '留下');
    await storage.write(
      batchOf({
        meta: metaOf([removed, kept], 1),
        putCanvases: [removed, kept],
        putTabStates: [tabStateOf(removed.id, '一'), tabStateOf(removed.id, '二'), keptTab],
      }),
      0,
    );
    await storage.write(
      batchOf({
        meta: metaOf([kept], 1),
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
      result: snapshot.canvases.length,
    }));
    await expect(storage.update(decide, meta.editorEpoch)).resolves.toBe(1);
    expect(decide).toHaveBeenCalledExactlyOnceWith({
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
    const { name, storage: writer, canvas, meta } = await seededStorage('broadcast');
    const reader = await openReady(name);
    const received: StorageChange[] = [];
    const echoed: StorageChange[] = [];
    reader.onChange((change) => received.push(change));
    writer.onChange((change) => echoed.push(change));
    const added = canvasOf('画布 2');
    const batch = batchOf({
      meta: metaOf([canvas, added], meta.editorEpoch),
      putCanvases: [added],
      putTabStates: [tabStateOf(added.id, '新页签')],
    });
    await expect(writer.write(batch, meta.editorEpoch + 1)).rejects.toMatchObject({
      kind: 'editor-changed',
    });
    await writer.write(batch, meta.editorEpoch);
    await vi.waitFor(() => expect(received).toHaveLength(1));
    expect(received).toEqual([{ canvasIds: [added.id], isMetaChanged: true }]);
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

describe('IndexedDB 存储：版本和升级', () => {
  test('库的版本比程序要的新：打开成 newer，照样读得出来，版本不变', async () => {
    const { name, canvas, tabState, meta } = await seededStorage('newer');
    (await openRaw(name, NEXT_VERSION)).close();
    const opening = await openIndexedDbStorage({ name, schema: BASE_SCHEMA });
    const storage = openedStorage(opening, 'newer');
    await expect(storage.read()).resolves.toEqual({
      meta,
      canvases: [{ key: canvas.id, value: canvas }],
      tabStates: [{ key: tabState.tabId, value: tabState }],
    });
    expect((await rawContents(name)).version).toBe(NEXT_VERSION);
  });

  test('库比程序要的旧：带新版本号打开、在升级事务里跑迁移，旧连接收到 version-change', async () => {
    const { name, storage: old, canvas, tabState, meta } = await seededStorage('migrate');
    const reasons: string[] = [];
    old.onClosed((reason) => reasons.push(reason));
    const migrate = vi.fn<StorageMigration['migrate']>(renameCanvases);
    const opening = await openIndexedDbStorage({ name, schema: nextSchemaWith(migrate) });
    const storage = openedStorage(opening, 'ready');
    expect(migrate).toHaveBeenCalledExactlyOnceWith({
      meta,
      canvases: [canvas],
      tabStates: [tabState],
    });
    const migrated = { ...canvas, name: `${canvas.name}${MIGRATED_SUFFIX}` };
    await expect(rawContents(name)).resolves.toMatchObject({
      version: NEXT_VERSION,
      meta: [meta],
      canvases: [migrated],
      tabStates: [tabState],
    });
    await expect(storage.read()).resolves.toMatchObject({
      canvases: [{ key: canvas.id, value: migrated }],
    });
    expect(reasons).toEqual(['version-change']);
  });

  test('迁移抛错：打开成 upgrade-failed，库的版本和内容原样，按原来的版本还打得开', async () => {
    const { name, canvas, meta } = await seededStorage('migrate-fails');
    const before = await rawContents(name);
    const schema = nextSchemaWith(() => {
      throw new Error('测试注入的迁移失败');
    });
    const opening = await openIndexedDbStorage({ name, schema });
    expect(opening.status).toBe('upgrade-failed');
    await expect(rawContents(name)).resolves.toEqual(before);
    const reopened = await openReady(name);
    await expect(reopened.read()).resolves.toMatchObject({
      meta,
      canvases: [{ key: canvas.id, value: canvas }],
    });
  });

  test('要升级时别的连接不肯关：打开成 blocked，onBlocked 被调', async () => {
    const { name } = await seededStorage('blocked');
    // 不处理 versionchange 的连接一直开着，挡住升级；用例结束时关掉
    await openRaw(name);
    const onBlocked = vi.fn<() => void>();
    const opening = await openIndexedDbStorage({
      name,
      schema: nextSchemaWith((records) => records),
      onBlocked,
    });
    expect(opening.status).toBe('blocked');
    expect(onBlocked).toHaveBeenCalledOnce();
  });
});

describe('IndexedDB 存储：暂存没写进去的改动', () => {
  test('暂存的改动原样读回来，后一次覆盖前一次，清掉以后读成 undefined', async () => {
    const name = newDatabaseName('stash');
    const stashKey = newStashKey(name);
    const opening = await openIndexedDbStorage({ name, schema: BASE_SCHEMA, stashKey });
    const storage = openedStorage(opening, 'ready');
    const canvas = canvasOf('没写进去的画布');
    const first: StashedWrites = {
      epoch: 4,
      batch: batchOf({
        meta: metaOf([canvas], 4),
        putCanvases: [canvas],
        putTabStates: [tabStateOf(canvas.id, '草稿')],
        deleteTabStates: [createTabId()],
        quarantine: [QUARANTINED],
      }),
    };
    const second: StashedWrites = { epoch: 4, batch: batchOf({ deleteCanvases: [canvas.id] }) };
    expect(storage.readStash()).toBeUndefined();
    storage.stash(first);
    // 存下来的带着这个库的结构版本，换了版本的程序读回来时据此迁移
    expect(JSON.parse(sessionStorage.getItem(stashKey) ?? 'null')).toMatchObject({
      version: BASE_SCHEMA.version,
      epoch: 4,
    });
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
    const opening = await openIndexedDbStorage({ name, schema: BASE_SCHEMA, stashKey });
    const storage = openedStorage(opening, 'ready');
    sessionStorage.setItem(stashKey, '{不是 JSON');
    expect(storage.readStash()).toBeUndefined();
    sessionStorage.setItem(stashKey, JSON.stringify({ epoch: -1, batch: { putCanvases: 'x' } }));
    expect(storage.readStash()).toBeUndefined();
  });

  test('第 1 版的页面暂存的改动（不带版本号）：刷新进第 2 版的程序读回来是迁过的', async () => {
    const name = newDatabaseName('stash-v1');
    const stashKey = newStashKey(name);
    const opening = await openIndexedDbStorage({ name, schema: BASE_SCHEMA, stashKey });
    const storage = openedStorage(opening, 'ready');
    const canvas = canvasOf('第 1 版');
    const oldChat = { ...tabStateOf(canvas.id, '草稿'), component: 'openatelier.agents/chat' };
    const fromVersion1 = { epoch: 4, batch: batchOf({ putTabStates: [oldChat] }) };
    sessionStorage.setItem(stashKey, JSON.stringify(fromVersion1));
    expect(storage.readStash()?.batch.putTabStates).toEqual([
      { ...oldChat, component: 'openatelier.chat/chat' },
    ]);
  });

  test('申请长期保存：浏览器批不批都给一个真假值，不报错', async () => {
    const storage = await openReady(newDatabaseName('persist'));
    expect(typeof (await storage.requestPersistence())).toBe('boolean');
  });
});
