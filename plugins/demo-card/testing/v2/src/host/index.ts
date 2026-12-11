// 演示卡 v2 新加的后台部分（需求 0246，设计第 13.3 节）：只在测试里由 testkit 的 DEMO_CARD_V2 覆盖盖到 src/host/ 下现打，
// 在 testing/ 下进不了仓库打的 v1 包
import type { HostPluginContext } from '@openatelier/sdk/plugin-context';
import type { GreetersPoint } from '@openatelier/plugin-demo-service/shared';

/** 往演示服务的口子「回声的说法」里插一个新位置 loud：把字变成大写。 */
export function apply(ctx: HostPluginContext): void {
  ctx.extensions.contribute<GreetersPoint>('openatelier.demo-service/greeters', {
    id: 'loud',
    title: { 'zh-CN': '大声说', en: 'Loud' },
    greet: (text) => text.toUpperCase(),
  });
}
