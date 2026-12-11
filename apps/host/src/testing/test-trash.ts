// 测试起的 host（进程入口 example-host.ts、fake-agents-host.ts，进程内 startExampleHostInProcess）移进废纸篓的东西，一律移进
// 数据目录旁边的「废纸篓」目录，不碰主人的废纸篓（设计第 10.1 节）
import { randomUUID } from 'node:crypto';
import { mkdir, readdir, rename } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { RemoteError } from '@openatelier/protocol';

const TEST_TRASH_DIRECTORY = '废纸篓';

// 移进去的名字是「<uuid>-<原来的名字>」，uuid 是 36 个字符加一个短横线
const TRASHED_PREFIX_LENGTH = 37;

function isMissing(error: unknown): boolean {
  return error instanceof Error && Reflect.get(error, 'code') === 'ENOENT';
}

/**
 * 这个数据目录的测试废纸篓：把一项移进去（同一个卷，改名一定成）。跟这台电脑的废纸篓守同一个约定：东西不在回 `NOT_FOUND`。
 */
export function intoTestTrash(home: string): (path: string) => Promise<void> {
  const trash = join(dirname(home), TEST_TRASH_DIRECTORY);
  return async (path) => {
    await mkdir(trash, { recursive: true });
    try {
      await rename(path, join(trash, `${randomUUID()}-${basename(path)}`));
    } catch (error) {
      if (isMissing(error)) {
        throw new RemoteError({ code: 'NOT_FOUND', message: `找不到 ${path}` }, { cause: error });
      }
      throw error;
    }
  };
}

/** 测试 host 移进「废纸篓」的东西，按原来的名字列出来；什么都没移过是空的。 */
export async function trashedNamesOf(home: string): Promise<string[]> {
  const names = await readdir(join(dirname(home), TEST_TRASH_DIRECTORY)).catch(() => []);
  return names.map((name) => name.slice(TRASHED_PREFIX_LENGTH)).toSorted();
}
