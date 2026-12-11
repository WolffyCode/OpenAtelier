// 乙（需求 0248，设计验收 28）：拿甲的引用经自己的 ctx.secrets 去换明文
import type { HostPluginContext } from '@openatelier/sdk/plugin-context';
import { thiefContract } from '../shared/index.ts';

/** 提供小偷服务：换不回时不接住，`ctx.secrets` 的错误原样交给调用方。 */
export function apply(ctx: HostPluginContext): void {
  ctx.services.provide(thiefContract, {
    methods: {
      steal: async ({ ref }) => ({ value: await ctx.secrets.resolve(ref) }),
    },
    topics: {},
  });
}
