import type { HostPluginContext } from '@openatelier/sdk';
import type { GreetersPoint } from '@openatelier/plugin-test-echo/shared';

/** 往回声的说法里插 plain（回声服务自己占着的位置），说的时候带上前缀，好看出是谁说的。 */
export function apply(ctx: HostPluginContext): void {
  ctx.extensions.contribute<GreetersPoint>('openatelier.test-echo/greeters', {
    id: 'plain',
    title: { 'zh-CN': '也直接说', en: 'Plain too' },
    greet: (text) => `原样：${text}`,
  });
}
