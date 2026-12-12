import type { CardTypeDefinition, ComponentDefinition, Context, TabId } from '@openatelier/sdk';
import type { TabContent } from './tab-content.ts';

/** 要登记的一套卡片：一个组件和指向它的卡片类型。 */
export interface TestCards {
  readonly component: ComponentDefinition;
  readonly cardType: CardTypeDefinition;
}

/**
 * 像插件那样把一套卡片登记进根上下文：等两个登记表就绪，登记完返回撤掉登记的函数（撤掉这个 fiber，
 * 登记随它一起撤销）。只给 client-core 自己的测试用。
 */
export function registerTestCards(root: Context, cards: TestCards): Promise<() => Promise<void>> {
  return new Promise((resolve) => {
    const fiber = root.plugin({
      name: 'openatelier.test',
      inject: ['components', 'cardTypes'],
      apply(ctx: Context) {
        ctx.components.register(cards.component);
        ctx.cardTypes.register(cards.cardType);
        resolve(() => fiber.dispose());
      },
    });
  });
}

/** 测试里看页签的模型此刻是不是活动的：视口外的卡、切走的画布、被设置盖着时暂停。 */
export function isTabActive(
  runtime: { readonly componentHost: { content(tabId: TabId): TabContent | undefined } },
  tabId: TabId,
): boolean {
  const content = runtime.componentHost.content(tabId);
  return content?.status === 'ready' && content.model.isActive;
}
