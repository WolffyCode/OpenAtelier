// 测试起的 host（进程入口 example-host.ts、fake-agents-host.ts，进程内 startExampleHostInProcess）移进废纸篓的东西，一律移进
// 数据目录旁边的「废纸篓」目录，不碰主人的废纸篓（设计第 10.1 节）
import { randomUUID } from 'node:crypto';
import { cp, mkdir, readdir, rename, rm } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { RemoteError } from '@openatelier/protocol';

const TEST_TRASH_DIRECTORY = '废纸篓';

// 移进去的名字是「<uuid>-<原来的名字>」，uuid 是 36 个字符加一个短横线
const TRASHED_PREFIX_LENGTH = 37;

type RenameItem = (from: string, to: string) => Promise<void>;

function hasCode(error: unknown, code: string): boolean {
  return error instanceof Error && Reflect.get(error, 'code') === code;
}

// 改名挪过去；跨卷（EXDEV）改名不成，就整个拷过去再删掉原处
async function moveItem(from: string, to: string, renameItem: RenameItem): Promise<void> {
  try {
    await renameItem(from, to);
    return;
  } catch (error) {
    if (!hasCode(error, 'EXDEV')) {
      throw error;
    }
  }
  await cp(from, to, { recursive: true, errorOnExist: true, force: false, verbatimSymlinks: true });
  await rm(from, { recursive: true });
}

/**
 * 这个数据目录的测试废纸篓：把一项移进去。跟这台电脑的废纸篓守同一个约定：哪个卷上的东西都移得了（真废纸篓每个卷有一个；
 * 这里只有一个，跨卷就拷过去再删，主人的家目录在外置卷上时文件服务测试的目录跟它不在一个卷），东西不在回 `NOT_FOUND`。
 * `renameItem` 只给单测换成跨卷会失败的改名。
 */
export function intoTestTrash(
  home: string,
  renameItem: RenameItem = rename,
): (path: string) => Promise<void> {
  const trash = join(dirname(home), TEST_TRASH_DIRECTORY);
  return async (path) => {
    await mkdir(trash, { recursive: true });
    try {
      await moveItem(path, join(trash, `${randomUUID()}-${basename(path)}`), renameItem);
    } catch (error) {
      if (hasCode(error, 'ENOENT')) {
        throw new RemoteError({ code: 'NOT_FOUND', message: `找不到 ${path}` }, { cause: error });
      }
      throw error;
    }
  };
}

/** 测试 host 移进「废纸篓」的、原来叫 `name` 的那一项现在在哪；没有是 undefined。 */
export async function trashedPathOf(home: string, name: string): Promise<string | undefined> {
  const trash = join(dirname(home), TEST_TRASH_DIRECTORY);
  const names = await readdir(trash).catch(() => []);
  const found = names.find((each) => each.slice(TRASHED_PREFIX_LENGTH) === name);
  return found === undefined ? undefined : join(trash, found);
}

/** 测试 host 移进「废纸篓」的东西，按原来的名字列出来；什么都没移过是空的。 */
export async function trashedNamesOf(home: string): Promise<string[]> {
  const names = await readdir(join(dirname(home), TEST_TRASH_DIRECTORY)).catch(() => []);
  return names.map((name) => name.slice(TRASHED_PREFIX_LENGTH)).toSorted();
}
