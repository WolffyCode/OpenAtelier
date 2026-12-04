import {
  META_KEY,
  STORE_NAMES,
  TAB_STATES_BY_CANVAS,
  type StoredEntry,
  type StoredSnapshot,
  type WriteBatch,
} from '@openatelier/client-core';

/** 三张存工作台数据的表，加上隔离表：每个写事务都要带上全部四张。 */
export const ALL_STORES = [
  STORE_NAMES.meta,
  STORE_NAMES.canvases,
  STORE_NAMES.tabStates,
  STORE_NAMES.quarantine,
];

/**
 * 把一个 IndexedDB 请求包成 Promise。在事务里依次 await 这些 Promise 是安全的：成功回调里接着发下一个
 * 请求，事务不会在中间自动提交；但不能 await 别的异步操作。
 */
export function requestResult<Result>(request: IDBRequest<Result>): Promise<Result> {
  return new Promise((resolve, reject) => {
    request.addEventListener('success', () => resolve(request.result));
    request.addEventListener('error', () =>
      reject(request.error ?? new Error('IndexedDB 请求失败')),
    );
  });
}

/** 事务结束：提交成功时完成，中止或出错时失败。 */
export function transactionDone(transaction: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    transaction.addEventListener('complete', () => resolve());
    const fail = (): void =>
      reject(transaction.error ?? new DOMException('事务被中止了', 'AbortError'));
    transaction.addEventListener('abort', fail);
    transaction.addEventListener('error', fail);
  });
}

async function entriesOf(store: IDBObjectStore): Promise<StoredEntry[]> {
  const [keys, values] = await Promise.all([
    requestResult(store.getAllKeys()),
    requestResult(store.getAll()),
  ]);
  // 我们的 key 都是字符串；万一碰到别的类型，转成 JSON 也认得出来
  return keys.map((key, index) => ({
    key: typeof key === 'string' ? key : JSON.stringify(key),
    value: values[index],
  }));
}

/** 在一个事务里读出三张表。 */
export async function readSnapshot(transaction: IDBTransaction): Promise<StoredSnapshot> {
  const [meta, canvases, tabStates] = await Promise.all([
    requestResult(transaction.objectStore(STORE_NAMES.meta).get(META_KEY)),
    entriesOf(transaction.objectStore(STORE_NAMES.canvases)),
    entriesOf(transaction.objectStore(STORE_NAMES.tabStates)),
  ]);
  return { meta, canvases, tabStates };
}

/** 在一个读写事务里按「隔离、删除、写入」的顺序执行一批改动。 */
export async function applyBatch(transaction: IDBTransaction, batch: WriteBatch): Promise<void> {
  const quarantine = transaction.objectStore(STORE_NAMES.quarantine);
  const canvases = transaction.objectStore(STORE_NAMES.canvases);
  const tabStates = transaction.objectStore(STORE_NAMES.tabStates);
  batch.quarantine.forEach((record) => quarantine.add(record));
  const byCanvas = tabStates.index(TAB_STATES_BY_CANVAS);
  const clearedKeys = await Promise.all(
    batch.deleteTabStatesOfCanvases.map((canvasId) =>
      requestResult(byCanvas.getAllKeys(IDBKeyRange.only(canvasId))),
    ),
  );
  clearedKeys.flat().forEach((key) => tabStates.delete(key));
  batch.deleteCanvases.forEach((key) => canvases.delete(key));
  batch.deleteTabStates.forEach((key) => tabStates.delete(key));
  batch.putCanvases.forEach((record) => canvases.put(record));
  batch.putTabStates.forEach((record) => tabStates.put(record));
  if (batch.meta !== undefined) {
    transaction.objectStore(STORE_NAMES.meta).put(batch.meta, META_KEY);
  }
}

/**
 * 不带版本号打开数据库：拿到的是它现在的版本，不会触发升级。
 * @throws（Promise 失败）打不开时
 */
export function openAtCurrentVersion(name: string): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(name);
    request.addEventListener('success', () => resolve(request.result));
    request.addEventListener('error', () => reject(request.error));
  });
}

/** 新建第 1 版的四张表和 `tabStates` 上按画布查的索引。 */
export function createStores(database: IDBDatabase): void {
  database.createObjectStore(STORE_NAMES.meta);
  database.createObjectStore(STORE_NAMES.canvases, { keyPath: 'id' });
  const tabStates = database.createObjectStore(STORE_NAMES.tabStates, { keyPath: 'tabId' });
  tabStates.createIndex(TAB_STATES_BY_CANVAS, 'canvasId');
  database.createObjectStore(STORE_NAMES.quarantine, { autoIncrement: true });
}
