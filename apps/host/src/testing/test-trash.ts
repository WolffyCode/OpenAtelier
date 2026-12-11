import { readdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';

/** 测试 host（`example-host.ts`）移进废纸篓的东西都放在数据目录旁边的这个目录里。 */
export const TEST_TRASH_DIRECTORY = '废纸篓';

// 移进去的名字是「<uuid>-<原来的名字>」，uuid 是 36 个字符加一个短横线
const TRASHED_PREFIX_LENGTH = 37;

/** 测试 host 移进「废纸篓」的东西，按原来的名字列出来；什么都没移过是空的。 */
export async function trashedNamesOf(home: string): Promise<string[]> {
  const names = await readdir(join(dirname(home), TEST_TRASH_DIRECTORY)).catch(() => []);
  return names.map((name) => name.slice(TRASHED_PREFIX_LENGTH)).toSorted();
}
