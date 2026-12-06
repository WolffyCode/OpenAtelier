import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

// 一次建这么多个文件：再多会撞到能同时打开的文件数上限
const FILL_BATCH = 500;

/**
 * 在 `directory` 里建 `count` 个空文件，叫 `file-0.txt`、`file-1.txt`……；目录没有就建。在 host 的临时主目录
 * （`HostProcess.userHome`）里摆大目录用，比如文件服务和文件选择器的性能用例。
 */
export async function fillDirectory(directory: string, count: number): Promise<void> {
  await mkdir(directory, { recursive: true });
  const names = Array.from({ length: count }, (_, index) => `file-${String(index)}.txt`);
  for (let start = 0; start < names.length; start += FILL_BATCH) {
    await Promise.all(
      names.slice(start, start + FILL_BATCH).map((name) => writeFile(join(directory, name), '')),
    );
  }
}
