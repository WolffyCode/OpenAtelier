import { agentIdSchema, hostIdSchema } from '@openatelier/protocol';
import { expect, test } from 'vitest';
import { startHeadlessClient } from './headless-client.ts';

// 用运行环境自己的 WebSocket 连一个没人听的端口：连不上就是 offline，关掉之后不再重连
test('无头客户端用平台的 WebSocket 连 host，连不上时变成 offline，关掉后撤掉连接', async () => {
  const hostId = hostIdSchema.parse('nowhere');
  const address = 'ws://127.0.0.1:9/ws';
  const client = startHeadlessClient({ endpoints: [{ address, credential: 'none' }] });
  expect(client.hosts.byAddress(address)?.state).toBe('connecting');
  expect(client.root.hosts.list()).toEqual(client.hosts.list());
  expect(
    client.root.conversations.get({ hostId, agentId: agentIdSchema.parse(crypto.randomUUID()) }),
  ).toBeUndefined();
  await expect.poll(() => client.hosts.byAddress(address)?.state).toBe('offline');
  await client.close();
  expect(client.hosts.list()).toEqual([]);
});
