import {
  META_KEY,
  RECORDS_BY_GROUP,
  STORE_NAMES,
  type StoredRecord,
  type StoredSnapshot,
  type WriteBatch,
} from '@openatelier/client-core';

/** `meta`、按分区存的记录，加上隔离表：每个写事务都要带上全部三张（需求 0281）。 */
export const ALL_STORES = [STORE_NAMES.meta, STORE_NAMES.records, STORE_NAMES.quarantine];

/** `records` 表的 key：`[分区, 类别, key]`。 */
const RECORD_KEY_PATH = ['partition', 'collection', 'key'];
/** 按组查的索引：`[分区, 类别, 组]`；没记组的记录不进这个索引。 */
const GROUP_KEY_PATH = ['partition', 'collection', 'group'];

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

/** 在一个事务里读出 `meta` 和全部记录。 */
export async function readSnapshot(transaction: IDBTransaction): Promise<StoredSnapshot> {
  const [meta, records] = await Promise.all([
    requestResult<unknown>(transaction.objectStore(STORE_NAMES.meta).get(META_KEY)),
    requestResult<unknown[]>(transaction.objectStore(STORE_NAMES.records).getAll()),
  ]);
  return { meta, records: records.flatMap(storedRecordOf) };
}

function textField(raw: object, field: string): string | undefined {
  const value: unknown = Reflect.get(raw, field);
  return typeof value === 'string' ? value : undefined;
}

// 表的 key 就是这三个字段，所以读得出来的记录都带着它们；值由分区的主人自己校验，这里原样交出去
function storedRecordOf(raw: unknown): StoredRecord[] {
  if (typeof raw !== 'object' || raw === null) {
    return [];
  }
  const partition = textField(raw, 'partition');
  const collection = textField(raw, 'collection');
  const key = textField(raw, 'key');
  if (partition === undefined || collection === undefined || key === undefined) {
    return [];
  }
  const value: unknown = Reflect.get(raw, 'value');
  return [{ partition, collection, key, group: textField(raw, 'group'), value }];
}

/** 在这个读写事务里按「隔离、删除、写入」的顺序执行一批；不等事务结束。 */
export async function applyBatch(transaction: IDBTransaction, batch: WriteBatch): Promise<void> {
  const quarantine = transaction.objectStore(STORE_NAMES.quarantine);
  const records = transaction.objectStore(STORE_NAMES.records);
  batch.quarantine.forEach((record) => quarantine.add(record));
  const byGroup = records.index(RECORDS_BY_GROUP);
  const clearedKeys = await Promise.all(
    batch.deleteGroups.map(({ partition, collection, group }) =>
      requestResult(byGroup.getAllKeys(IDBKeyRange.only([partition, collection, group]))),
    ),
  );
  clearedKeys.flat().forEach((key) => records.delete(key));
  batch.delete.forEach(({ partition, collection, key }) =>
    records.delete([partition, collection, key]),
  );
  batch.put.forEach((record) => records.put(record));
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

/** 新建第 2 版的三张表和 `records` 上按组查的索引（需求 0281）。 */
export function createStores(database: IDBDatabase): void {
  database.createObjectStore(STORE_NAMES.meta);
  const records = database.createObjectStore(STORE_NAMES.records, { keyPath: RECORD_KEY_PATH });
  records.createIndex(RECORDS_BY_GROUP, GROUP_KEY_PATH);
  database.createObjectStore(STORE_NAMES.quarantine, { autoIncrement: true });
}
