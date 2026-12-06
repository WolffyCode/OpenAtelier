import { randomUUID } from 'node:crypto';
import { chmod, readFile, realpath, rename, rm, stat, writeFile } from 'node:fs/promises';

/** 读出来的文字；没有文件是空的。读不了时说出原因，只给日志用。 */
export type ConfigFileRead =
  | { readonly kind: 'text'; readonly text: string }
  | { readonly kind: 'unreadable'; readonly detail: string };

/** 读、换配置文件；测试换成能在中途插一手的。 */
export interface ConfigFiles {
  read(path: string): Promise<ConfigFileRead>;
  /**
   * 文件还是 `from` 的样子就换成 `to`，返回换了没有。先写临时文件再改名，不会留下写了一半的；
   * 是软链接时换它指着的那个文件，用户把配置放在自己的仓库里时链接还在。
   * @throws 写不了时（没权限、盘满；错误原样抛出）
   */
  replace(path: string, change: { readonly from: string; readonly to: string }): Promise<boolean>;
}

const NEW_FILE_MODE = 0o600;
const PERMISSION_BITS = 0o777;

function isMissing(error: unknown): boolean {
  return error instanceof Error && 'code' in error && error.code === 'ENOENT';
}

/** 没有这个文件时用 `fallback`，别的错误照抛。 */
async function unlessMissing<Result>(action: Promise<Result>, fallback: Result): Promise<Result> {
  try {
    return await action;
  } catch (error) {
    if (isMissing(error)) {
      return fallback;
    }
    throw error;
  }
}

function readText(path: string): Promise<string> {
  return unlessMissing(readFile(path, 'utf8'), '');
}

/** 直接读写盘上的文件。 */
export const CONFIG_FILES: ConfigFiles = {
  async read(path) {
    try {
      return { kind: 'text', text: await readText(path) };
    } catch (error) {
      return { kind: 'unreadable', detail: String(error) };
    }
  },
  async replace(path, { from, to }) {
    const target = await unlessMissing(realpath(path), path);
    const mode = await unlessMissing(
      stat(target).then((info) => info.mode & PERMISSION_BITS),
      NEW_FILE_MODE,
    );
    const temporary = `${target}.${randomUUID()}.tmp`;
    try {
      await writeFile(temporary, to, { mode });
      // 建文件时的权限会被 umask 去掉几位，再设一遍
      await chmod(temporary, mode);
      const isUnchanged = (await readText(target)) === from;
      if (isUnchanged) {
        await rename(temporary, target);
      }
      return isUnchanged;
    } finally {
      await rm(temporary, { force: true });
    }
  },
};
