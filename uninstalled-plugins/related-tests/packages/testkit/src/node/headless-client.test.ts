import { defineRpc, defineService, hostContract, z, type HostStatus } from '@openatelier/sdk';
import { expect, test } from 'vitest';
import { startHeadlessClient } from '../headless-client.ts';
import { startHostProcess } from './host-process.ts';

// testkit 不能依赖 apps/host（依赖方向），跟 host-process.ts 一样按仓库里的位置找入口：带示例插件的那个
const EXAMPLE_HOST_ENTRY = new URL(
  '../../../../apps/host/src/testing/example-host.ts',
  import.meta.url,
);
// 起 host 进程、等它打 READY 要几秒
const PROCESS_TEST_TIMEOUT_MS = 30_000;

// 示例插件的 `example.echo`：只取这一个方法，客户端按契约调它不用引入 apps/host 里的声明
const exampleEcho = defineService('example', {
  version: '1.0',
  methods: {
    echo: defineRpc({
      input: z.object({ text: z.string() }),
      output: z.object({ text: z.string() }),
      risk: 'read',
      describe: '原样返回',
    }),
  },
  topics: {},
});

test(
  '无头客户端连上真的 host：认下它报的 hostId，订到 host.status，调得通方法',
  async () => {
    const host = await startHostProcess({ entry: EXAMPLE_HOST_ENTRY });
    const client = startHeadlessClient({
      endpoints: [{ address: host.url, credential: host.credential }],
    });
    try {
      const hostId = await client.hosts.whenOnline(host.url);
      expect(hostId).toBe(host.hostId);
      const status = await new Promise<HostStatus>((resolve) => {
        client.hosts
          .proxy(hostContract)
          .watch(
            'status',
            { hostId },
            { onOpening: ({ data }) => resolve(data), onEvent: () => undefined },
          );
      });
      expect(status.services['example']?.state).toBe('online');
      await expect(
        client.hosts.proxy(exampleEcho).call('echo', { hostId, text: '你好' }),
      ).resolves.toEqual({ text: '你好' });
    } finally {
      await client.close();
      await host.stop();
    }
  },
  PROCESS_TEST_TIMEOUT_MS,
);
