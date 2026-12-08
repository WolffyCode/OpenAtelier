import type { StorageMigration } from '../schema.ts';
import { splitChatPlugins } from './v2-split-chat-plugins.ts';

/** 画布存储从第 1 版往上的每一步迁移，按 `toVersion` 从小到大排。只导出这张表。 */
export const STORAGE_MIGRATIONS: readonly StorageMigration[] = [splitChatPlugins];
