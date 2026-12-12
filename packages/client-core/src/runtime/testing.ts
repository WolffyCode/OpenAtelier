import type { CardTypeDefinition, ComponentDefinition, Context } from '@openatelier/sdk';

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
