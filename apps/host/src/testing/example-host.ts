// 契约测试起的 host 进程的入口：只挂示例服务，插件仓是空的；移进废纸篓的一律移进数据目录旁边的「废纸篓」目录，不碰主人的
import { randomUUID } from 'node:crypto';
import { mkdir, rename } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { runHostProcess } from '../run-host.ts';
import { exampleServices } from './example-services.ts';
import { TEST_TRASH_DIRECTORY } from './test-trash.ts';

function intoTestTrash(home: string): (path: string) => Promise<void> {
  const trash = join(dirname(home), TEST_TRASH_DIRECTORY);
  return async (path) => {
    await mkdir(trash, { recursive: true });
    await rename(path, join(trash, `${randomUUID()}-${basename(path)}`));
  };
}

await runHostProcess({ testServices: [exampleServices], trashOf: intoTestTrash });
