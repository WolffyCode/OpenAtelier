import type { PagePluginContext } from '@openatelier/sdk';
import { createElement } from 'react';
import { BEHAVIOUR } from './behaviour.ts';

// 根绝对定位在窗口左下角：不占工作台网格的格子，也不挡点击
const ROOT_STYLE = {
  position: 'absolute',
  left: 0,
  bottom: 0,
  margin: 0,
  pointerEvents: 'none',
} as const;

// 打包时记录登记跑在 Node 里：不抛、不等、没有动画帧，只在页面上照配置来
const isOnPage = Reflect.has(globalThis, 'document');

function isFailingHere(): boolean {
  const { failsWhenQueryHas } = BEHAVIOUR;
  if (failsWhenQueryHas === null || !isOnPage) {
    return false;
  }
  return failsWhenQueryHas === '' || new URLSearchParams(location.search).has(failsWhenQueryHas);
}

// 两次动画帧以后算画出了第一帧（跟原型量的口径一样）
function afterFirstFrame(report: () => void): void {
  requestAnimationFrame(() => requestAnimationFrame(report));
}

// 晚起：在页面上 import 求值就晚这么久（apply 照打包的规矩同步做完）
if (isOnPage && BEHAVIOUR.delayMs > 0) {
  await new Promise((resolve) => setTimeout(resolve, BEHAVIOUR.delayMs));
}

/** 假界面系统插件（需求 0265、0284）：照 {@link BEHAVIOUR} 起不来、往一层挂根、报第一帧，交一个测试接口。 */
export function apply(ctx: PagePluginContext): void {
  if (isFailingHere()) {
    throw new Error(`${BEHAVIOUR.label} 的 apply 故意抛错`);
  }
  const label = `${BEHAVIOUR.label} ${ctx.self.version}`;
  ctx.layers.mount(BEHAVIOUR.layer, () => createElement('p', { style: ROOT_STYLE }, label));
  // 端到端从 openatelierTest.plugins 按插件 id 读它（需求 0284）
  ctx.testing?.expose({ label: () => label });
  if (BEHAVIOUR.shouldReportFirstFrame && isOnPage) {
    afterFirstFrame(() => ctx.layers.reportFirstFrame());
  }
}
