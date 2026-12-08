import { STORAGE_MIGRATIONS } from './migrations/index.ts';

/** 迁移时交给迁移函数的三张表的全部记录（隔离表只进不出，不迁移）。 */
export interface StoredRecords {
  /** `meta` 那一条；没有时是 `undefined`。 */
  readonly meta: unknown;
  readonly canvases: readonly unknown[];
  readonly tabStates: readonly unknown[];
}

/**
 * 升到某个结构版本要做的记录迁移：只处理记录的纯函数，必须同步跑完（IndexedDB 的升级事务里等别的
 * 异步操作，事务会自动提交）。抛错就中止升级，数据保持原样。表和索引的增减由各平台的存储实现自己做。
 */
export interface StorageMigration {
  /** 迁移完是第几版。 */
  readonly toVersion: number;
  migrate(records: StoredRecords): StoredRecords;
}

/** 存储的结构：版本号就是 IndexedDB 自己的数据库版本号，不另外存版本字段。 */
export interface StorageSchema {
  readonly version: number;
  /** 按 `toVersion` 从小到大排；第 1 版是新建，没有迁移。 */
  readonly migrations: readonly StorageMigration[];
}

/**
 * 程序现在要的存储结构。改了记录的结构、或者存下来的 id 换了，就加一版，并在 `migrations/` 里写一步怎么从上一版迁过来。
 * 第 2 版：对话树和对话卡拆成两个插件，组件和场景换了 id（需求 0119）。
 */
export const WORKBENCH_STORAGE_SCHEMA: StorageSchema = {
  version: 2,
  migrations: STORAGE_MIGRATIONS,
};

/**
 * 把 `fromVersion` 版的记录按顺序迁到 `schema.version` 版。
 * @throws 有一步迁移抛错时，原样抛出；中间缺了某一版的迁移时
 */
export function migrateRecords(
  records: StoredRecords,
  fromVersion: number,
  schema: StorageSchema,
): StoredRecords {
  let current = records;
  for (let version = fromVersion + 1; version <= schema.version; version += 1) {
    const migration = schema.migrations.find((candidate) => candidate.toVersion === version);
    if (migration === undefined) {
      throw new Error(`存储结构缺了升到第 ${version} 版的迁移`);
    }
    current = migration.migrate(current);
  }
  return current;
}
