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

/** 要等组件、卡片类型、渲染器的登记表，打开服务（模型发打开请求）和配置（配置组件读写自己的分类）。 */
export const inject = ['components', 'cardTypes', 'open', 'chatRenderers', 'config'];

/** 登记卡片夹具的组件、卡片类型、配置组件、渲染器和输入区控件；插件卸掉时登记自动撤掉。 */
export function apply(ctx: Context): void {
  registerRenderers(ctx);
  ctx.components.register(configComponent);
  for (const component of [note, counter, faulty, broken, links, textPage, webPage]) {
    ctx.components.register(component);
  }
  for (const cardType of cardTypes) {
    ctx.cardTypes.register(cardType);
  }
}
