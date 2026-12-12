import { randomUUID } from 'node:crypto';
import { open, rename, rm } from 'node:fs/promises';
import { messageOf } from '../remote/errors.ts';

/** 整份换掉一个文件要的东西。 */
export interface AtomicWrite {
  readonly text: string;
  /** 新文件的权限；建文件时 umask 会去掉几位，所以写完再设一遍。 */
  readonly mode: number;
  /** 临时文件写好、改名之前再问一次还换不换（配置文件「还是原来的样子才换」用）；不给就换。 */
  readonly shouldReplace?: () => Promise<boolean>;
  /** 前面一步已经失败、关临时文件又失败时，关的错记在这里（调用方接到 host 日志）；抛出去的是前面那一步的错。 */
  readonly warn: (message: string) => void;
}

/**
 * 整份换文件要碰的几样盘上操作。默认是 `node:fs/promises`；测试在真文件系统外面套一层记步骤的，核先后顺序（改名前后这几步
 * 的顺序用真文件系统观察不到，需求 0280）。
 */
export interface AtomicFileSystem {
  readonly open: (path: string, flags: string, mode: number) => Promise<AtomicFileHandle>;
  readonly rename: (from: string, to: string) => Promise<void>;
  /** 删掉临时文件；不在也不算错。 */
  readonly remove: (path: string) => Promise<void>;
}

/** 写临时文件用到的几样句柄操作（`FileHandle` 的一部分）。 */
interface AtomicFileHandle {
  writeFile(text: string): Promise<void>;
  chmod(mode: number): Promise<void>;
  sync(): Promise<void>;
  close(): Promise<void>;
}

const NODE_FILE_SYSTEM: AtomicFileSystem = {
  open,
  rename,
  remove: (path) => rm(path, { force: true }),
};
const CREATE_OR_TRUNCATE = 'w';

/**
 * 整份换掉一个文件：先写同目录的临时文件、同步到盘，再改名，进程被杀、断电时留下的都是完整的旧文件或新文件；临时文件不管
 * 换没换都收掉。不建上级目录。返回换了没有。host-core 里「写临时文件再改名」只此一份。
 * 改名前一定先同步：不然断电时改名可能已经落盘、内容还没落，读到空的或半截的文件（需求 0280）。Node 的 `sync()` 在 macOS 上
 * 就是 `F_FULLFSYNC`（libuv 的 `uv__fs_fsync`），每次约多 5 ms。不同步所在目录：那只保证刚写的这一次不丢，跟文件坏不坏无关。
 * @throws 写不了、同步不了时（没权限、盘满、上级目录不在；系统错误原样抛出），这时不改名
 */
export async function writeFileAtomically(
  path: string,
  write: AtomicWrite,
  files: AtomicFileSystem = NODE_FILE_SYSTEM,
): Promise<boolean> {
  const temporary = `${path}.${randomUUID()}.tmp`;
  try {
    const file = await files.open(temporary, CREATE_OR_TRUNCATE, write.mode);
    try {
      await file.writeFile(write.text);
      await file.chmod(write.mode);
      await file.sync();
    } catch (error) {
      // 前面一步已经失败：close 再失败也抛前面那一步的错，不然 close 的错会盖掉真正的原因（盘满、没权限）；close 的错记进日志
      await file.close().catch((closeError: unknown) => {
        write.warn(`关不上临时文件 ${temporary}：${messageOf(closeError)}`);
      });
      throw error;
    }
    await file.close();
    const shouldReplace = write.shouldReplace === undefined || (await write.shouldReplace());
    if (shouldReplace) {
      await files.rename(temporary, path);
    }
    return shouldReplace;
  } finally {
    await files.remove(temporary);
  }
}
