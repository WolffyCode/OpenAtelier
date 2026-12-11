import type { Context } from '@openatelier/sdk';
import { builtinRenderersOf } from './renderers.tsx';

/** 要等渲染器登记表就绪；外观给画成图片的 Mermaid 取主题色。 */
export const inject = ['chatRenderers', 'appearance'];

/** 登记自带的渲染器；插件卸掉时登记自动撤掉。 */
export function apply(ctx: Context): void {
  for (const renderer of builtinRenderersOf(ctx.appearance)) {
    ctx.chatRenderers.register(renderer);
  }
}
