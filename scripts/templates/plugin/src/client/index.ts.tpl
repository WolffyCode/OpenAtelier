import { defineCardType, defineComponent, type Context } from '@openatelier/sdk';
import { webView } from '@openatelier/ui';
import { messages } from '../../i18n/messages.ts';
import { cardModel } from './models/card.ts';
import { CardView } from './views/card-view.tsx';

const CARD_SIZE = { w: 8, h: 8 };

export const inject = ['components', 'cardTypes'];

export function apply(ctx: Context): void {
  const component = defineComponent({
    model: cardModel,
    views: { web: webView(CardView) },
    tab: { title: () => messages.ref('title'), icon: () => 'square', isDirty: () => false },
  });
  ctx.components.register(component);
  ctx.cardTypes.register(defineCardType({
    id: '__PLUGIN_ID__/__PLUGIN_NAME__', title: messages.ref('title'), icon: 'square', color: 'blue',
    component: component.id, defaultSize: CARD_SIZE,
  }));
}
