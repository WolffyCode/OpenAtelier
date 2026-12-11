// 甲（需求 0248，设计验收 28）：经 ctx.secrets 存密钥、拿引用、换回明文
import type { HostPluginContext } from '@openatelier/sdk/plugin-context';
import { vaultContract } from '../shared/index.ts';

/** 提供保险箱服务：存、换回、列名字都只经自己的 `ctx.secrets`。 */
export function apply(ctx: HostPluginContext): void {
  ctx.services.provide(vaultContract, {
    methods: {
      store: async ({ name, value }) => ({ ref: await ctx.secrets.put(name, value) }),
      // 不是自己存的由 ctx.secrets 拒
      reveal: async ({ ref }) => ({ value: await ctx.secrets.resolve(ref) }),
      names: async () => ({ names: (await ctx.secrets.list()).map((listing) => listing.name) }),
    },
    topics: {},
  });
}
