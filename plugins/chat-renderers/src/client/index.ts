import type { Context } from '@openatelier/sdk';
import { builtinRenderers } from './renderers.ts';

/** 插件 id。 */
export const name = 'openatelier.chat-renderers';

/** 要等渲染器登记表就绪。 */
export const inject = ['chatRenderers'];

/** 登记自带的渲染器；插件卸掉时登记自动撤掉。 */
export function apply(ctx: Context): void {
  for (const renderer of builtinRenderers) {
    ctx.chatRenderers.register(renderer);
  }
}
