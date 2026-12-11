import { randomUUID } from 'node:crypto';
import { chmod, rename, rm, writeFile } from 'node:fs/promises';

/**
 * 整份换掉一个文件：先写同目录的临时文件再改名，进程在哪一步被杀，留下的都是完整的旧文件或新文件。
 * 新文件的权限是 `mode`（建文件时 umask 会去掉几位，所以再设一遍）。不建上级目录。
 * @throws 写不了时（没权限、盘满、上级目录不在；系统错误原样抛出）
 */
export async function writeFileAtomically(path: string, text: string, mode: number): Promise<void> {
  const temporary = `${path}.${randomUUID()}.tmp`;
  try {
    await writeFile(temporary, text, { mode });
    await chmod(temporary, mode);
    await rename(temporary, path);
  } finally {
    await rm(temporary, { force: true });
  }
}
