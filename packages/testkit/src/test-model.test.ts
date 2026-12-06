import { createClientRoot, HostsService } from '@openatelier/client-core';
import { clientIdSchema, defineModel, z, type Context } from '@openatelier/sdk';
import { describe, expect, test } from 'vitest';
import { createTestModel } from './test-model.ts';

/** 建好时记下本机 host 的地址、ctx 上有没有共享对话数据。 */
const localHostModel = defineModel({
  type: 'openatelier.test/local-host',
  params: z.object({}),
  commands: {},
  create(ctx: Context, _params: Record<string, never>) {
    return {
      state: {
        localAddress: ctx.hosts.local()?.address ?? null,
        hasConversations: ctx.get('conversations') !== undefined,
      },
      commands: {},
    };
  },
});

// 传输永远连不上：这里只看登记的本机 host 能不能从模型里读到
function startOfflineHosts(): HostsService {
  return new HostsService(createClientRoot(), {
    platform: {
      connect: () => ({ send: () => undefined, close: () => undefined }),
      afterDelay: () => () => undefined,
      now: () => 0,
    },
    identity: { clientId: clientIdSchema.parse('test-model'), kind: 'page', version: '0.0.0' },
  });
}

describe('createTestModel', () => {
  test('给了的服务模型在 create 里就能用，没给的不在 ctx 上', async () => {
    const hosts = startOfflineHosts();
    hosts.add({ address: 'ws://local/ws', credential: 'c', isLocal: true });
    const model = await createTestModel(localHostModel, {}, { hosts });
    expect(model.getState()).toEqual({ localAddress: 'ws://local/ws', hasConversations: false });
  });
});
