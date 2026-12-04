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

/** 插件 id。 */
export const name = 'openatelier.demo';

/** 要等组件和卡片类型的登记表就绪。 */
export const inject = ['components', 'cardTypes'];

/** 登记示例卡片的组件和卡片类型；插件卸掉时登记自动撤掉。 */
export function apply(ctx: Context): void {
  for (const component of [note, counter, faulty, broken, links, textPage, webPage]) {
    ctx.components.register(component);
  }
  for (const cardType of cardTypes) {
    ctx.cardTypes.register(cardType);
  }
}
