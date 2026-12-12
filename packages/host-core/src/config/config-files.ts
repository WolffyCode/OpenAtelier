import { mkdir, readFile, realpath, stat } from 'node:fs/promises';
import { dirname } from 'node:path';
import { writeFileAtomically } from '../fs/atomic-write.ts';
import { isMissingFile } from '../fs/missing-file.ts';

/** 读出来的文字；没有文件是空的。读不了时说出原因，只给日志用。 */
type ConfigFileRead =
  | { readonly kind: 'text'; readonly text: string }
  | { readonly kind: 'unreadable'; readonly detail: string };

/** 读、换配置文件；测试换成能在中途插一手的。 */
export interface ConfigFiles {
  read(path: string): Promise<ConfigFileRead>;
  /**
   * 文件还是 `from` 的样子就换成 `to`，返回换了没有。先写临时文件再改名，不会留下写了一半的；
   * 是软链接时换它指着的那个文件，用户把配置放在自己的仓库里时链接还在。
   * 写失败时要附带记的一句（关不上临时文件这类）交给 `warn`。
   * @throws 写不了时（没权限、盘满；错误原样抛出）
   */
  replace(
    path: string,
    change: { readonly from: string; readonly to: string },
    warn: (message: string) => void,
  ): Promise<boolean>;
}

const NEW_FILE_MODE = 0o600;
const NEW_DIRECTORY_MODE = 0o700;
const PERMISSION_BITS = 0o777;

/** 没有这个文件时用 `fallback`，别的错误照抛。 */
async function unlessMissing<Result>(action: Promise<Result>, fallback: Result): Promise<Result> {
  try {
    return await action;
  } catch (error) {
    if (isMissingFile(error)) {
      return fallback;
    }
    throw error;
  }
}

function readText(path: string): Promise<string> {
  return unlessMissing(readFile(path, 'utf8'), '');
}

/**
 * 要写的文件所在的目录没有就建一个。用户把配置目录删了、紧接着又改设置时会遇到：目录是在监听到「目录没了」
 * 之后才重建的，不能等那一下。不连上级一起建：数据目录要是没了，不替用户又建出来一个。
 */
async function ensureParentDirectory(path: string): Promise<void> {
  try {
    await mkdir(dirname(path), { mode: NEW_DIRECTORY_MODE });
  } catch (error) {
    if (!(error instanceof Error && 'code' in error && error.code === 'EEXIST')) {
      throw error;
    }
  }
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
  async replace(path, { from, to }, warn) {
    const target = await unlessMissing(realpath(path), path);
    const mode = await unlessMissing(
      stat(target).then((info) => info.mode & PERMISSION_BITS),
      NEW_FILE_MODE,
    );
    await ensureParentDirectory(target);
    return writeFileAtomically(target, {
      text: to,
      mode,
      shouldReplace: async () => (await readText(target)) === from,
      warn,
    });
  },
};
