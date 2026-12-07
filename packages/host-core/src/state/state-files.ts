import { randomUUID } from 'node:crypto';
import { chmod, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { ensurePrivateDirectory } from '../fs/ensure-private-directory.ts';
import { systemErrorCodeOf } from '../fs/fs-errors.ts';
import { messageOf } from '../remote/errors.ts';

/** 读出来的文字；没有文件是空的（没存过）。读不了时说出原因，只给日志用。 */
type StateFileRead =
  | { readonly kind: 'text'; readonly text: string }
  | { readonly kind: 'unreadable'; readonly detail: string };

/** 读、写盘上的状态文件；测试换成能在中途插一手的。 */
export interface StateFiles {
  /** 没有文件读出来是空的，不算错。 */
  read(path: string): Promise<StateFileRead>;
  /**
   * 整份换掉：先写同目录的临时文件再改名，不会留下写了一半的文件。新建的文件只有自己能读写（0600）；
   * 所在的目录（状态目录下 `<插件 id>/` 这一级和状态目录本身）没有就建（0700），但不连更上级一起建。
   * @throws 写不了时（没权限、盘满、上级目录不在；系统错误原样抛出）
   */
  write(path: string, text: string): Promise<void>;
}

const PRIVATE_FILE_MODE = 0o600;
const MISSING_FILE = 'ENOENT';
const FILE_SUFFIX = '.json';

/** 一个状态文件的位置：状态目录下的 `<插件 id>/<状态名>.json`，正好在状态目录下面两级。 */
export function stateFileOf(stateDirectory: string, pluginId: string, name: string): string {
  return join(stateDirectory, pluginId, `${name}${FILE_SUFFIX}`);
}

/** 直接读写盘上的文件。 */
export const STATE_FILES: StateFiles = {
  async read(path) {
    try {
      return { kind: 'text', text: await readFile(path, 'utf8') };
    } catch (error) {
      if (systemErrorCodeOf(error) === MISSING_FILE) {
        return { kind: 'text', text: '' };
      }
      return { kind: 'unreadable', detail: messageOf(error) };
    }
  },
  async write(path, text) {
    // 状态文件在状态目录下正好两级（见 stateFileOf）：这两级没有就建。不连更上级一起建——数据目录要是没了，
    // 不替用户又建出来一个（跟配置文件一样）
    await ensurePrivateDirectory(dirname(dirname(path)));
    await ensurePrivateDirectory(dirname(path));
    const temporary = `${path}.${randomUUID()}.tmp`;
    try {
      await writeFile(temporary, text, { mode: PRIVATE_FILE_MODE });
      // 建文件时的权限会被 umask 去掉几位，再设一遍
      await chmod(temporary, PRIVATE_FILE_MODE);
      await rename(temporary, path);
    } finally {
      await rm(temporary, { force: true });
    }
  },
};
