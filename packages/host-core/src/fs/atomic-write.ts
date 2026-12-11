import { randomUUID } from 'node:crypto';
import { chmod, rename, rm, writeFile } from 'node:fs/promises';

/** 整份换掉一个文件要的东西。 */
export interface AtomicWrite {
  readonly text: string;
  /** 新文件的权限；建文件时 umask 会去掉几位，所以写完再设一遍。 */
  readonly mode: number;
  /** 临时文件写好、改名之前再问一次还换不换（配置文件「还是原来的样子才换」用）；不给就换。 */
  readonly shouldReplace?: () => Promise<boolean>;
}

/**
 * 整份换掉一个文件：先写同目录的临时文件再改名，进程在哪一步被杀，留下的都是完整的旧文件或新文件；临时文件
 * 不管换没换都收掉。不建上级目录。返回换了没有。host-core 里「写临时文件再改名」只此一份。
 * @throws 写不了时（没权限、盘满、上级目录不在；系统错误原样抛出）
 */
export async function writeFileAtomically(path: string, write: AtomicWrite): Promise<boolean> {
  const temporary = `${path}.${randomUUID()}.tmp`;
  try {
    await writeFile(temporary, write.text, { mode: write.mode });
    await chmod(temporary, write.mode);
    const shouldReplace = write.shouldReplace === undefined || (await write.shouldReplace());
    if (shouldReplace) {
      await rename(temporary, path);
    }
    return shouldReplace;
  } finally {
    await rm(temporary, { force: true });
  }
}
