import type { HostPluginContext } from '@openatelier/sdk';
import type { GreetersPoint } from '@openatelier/plugin-test-echo/shared';

/** 往回声的说法里插 plain（回声服务自己占着的位置），说的时候带上前缀（需求 0243）；回声回的 `by` 是这个插件。 */
export function apply(ctx: HostPluginContext): void {
  ctx.extensions.contribute<GreetersPoint>('openatelier.test-echo/greeters', {
    id: 'plain',
    title: { 'zh-CN': '顶替的直接说', en: 'Replacing plain' },
    greet: (text) => `顶替：${text}`,
  });
}
