import { configComponent } from './config-component.ts';
import { registerRenderers } from './renderers.ts';
import type { Context } from '@openatelier/sdk';
import {
  broken,
  cardTypes,
  counter,
  faulty,
  links,
  note,
  textPage,
  webPage,
} from './components.ts';

// 夹具只编进测试构建、不经打包（需求 0252 出入）：渲染器、打开、配置这几个登记表第 2 版 ctx 里没有，经 cordis 的 inject 拿
const KERNEL_REGISTRIES = ['open', 'chatRenderers', 'config'];

/** 登记卡片夹具的组件、卡片类型、配置组件、渲染器和输入区控件；插件卸掉时登记自动撤掉。 */
export async function apply(ctx: Context): Promise<void> {
  // 等里面那层跑完再算起好：cordis 的 inject 回调在微任务里才跑
  await ctx.inject(KERNEL_REGISTRIES, (inner) => {
    registerRenderers(inner);
    inner.components.register(configComponent);
    for (const component of [note, counter, faulty, broken, links, textPage, webPage]) {
      inner.components.register(component);
    }
    for (const cardType of cardTypes) {
      inner.cardTypes.register(cardType);
    }
  });
}
