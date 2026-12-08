import { existsSync } from 'node:fs';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fsPlacesSchema, z } from '@openatelier/sdk';
import { expect, test, vi } from 'vitest';
import { startHostProcess } from './host-process.ts';
import { connectProtocolClient, frameOf } from './protocol-client.ts';

// testkit 不能依赖 apps/host（依赖方向），跟 host-process.ts 一样按仓库里的位置找入口：带示例插件的那个
const EXAMPLE_HOST_ENTRY = new URL(
  '../../../../apps/host/src/testing/example-host.ts',
  import.meta.url,
);
// 起 host 进程、等它打 READY 要几秒
const PROCESS_TEST_TIMEOUT_MS = 30_000;
const MANAGED_VARIABLES = [
  'HOME',
  'OPENATELIER_HOME',
  'OPENATELIER_PORT',
  'OPENATELIER_TEST_CREDENTIAL_FILE',
];
const placesReplySchema = z.object({ ok: z.literal(true), output: fsPlacesSchema });
// startHostProcess 起进程之前先在临时目录下建这个前缀的目录
const HOST_ROOT_PREFIX = 'openatelier-host-';

async function hostRootsIn(directory: string): Promise<number> {
  const names = await readdir(directory);
  return names.filter((name) => name.startsWith(HOST_ROOT_PREFIX)).length;
}

test.each(MANAGED_VARIABLES)(
  'env 里给了它自己管的 %s：抛错、写明是哪个，不起进程',
  async (name) => {
    // 临时目录换成这条用例自己的：别的测试文件同时在起 host，数整个系统临时目录会数到它们的
    const ownTemporary = await mkdtemp(join(tmpdir(), 'openatelier-managed-'));
    vi.stubEnv('TMPDIR', ownTemporary);
    try {
      const rootsBefore = await hostRootsIn(ownTemporary);
      const starting = startHostProcess({
        entry: EXAMPLE_HOST_ENTRY,
        env: { [name]: '/elsewhere' },
      });

      await expect(starting).rejects.toThrow(`环境变量：${name}；`);
      expect(await hostRootsIn(ownTemporary)).toBe(rootsBefore);
    } finally {
      vi.unstubAllEnvs();
      await rm(ownTemporary, { recursive: true, force: true });
    }
  },
);

test(
  '给了 userHome：子进程的 HOME 就是它，返回的 userHome 也是它，停的时候不删它',
  async () => {
    const userHome = await mkdtemp(join(tmpdir(), 'openatelier-user-home-'));
    try {
      const host = await startHostProcess({ entry: EXAMPLE_HOST_ENTRY, userHome });
      const client = await connectProtocolClient(host.url);
      await client.hello(host.credential);
      client.send({ t: 'req', id: 'places', method: 'fs.places', input: {} });
      const reply = placesReplySchema.parse((await client.next(frameOf('res', 'places'))).result);
      client.close();
      await host.stop();

      expect(reply.output.known.home).toBe(userHome);
      expect(host.userHome).toBe(userHome);
      expect(existsSync(userHome)).toBe(true);
    } finally {
      await rm(userHome, { recursive: true, force: true });
    }
  },
  PROCESS_TEST_TIMEOUT_MS,
);
