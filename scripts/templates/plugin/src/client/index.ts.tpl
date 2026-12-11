import { defineCardType, defineComponent } from '@openatelier/sdk';
import type { PagePluginContext } from '@openatelier/sdk/plugin-context';
import { webView } from '@openatelier/ui';
import { messages } from '../../i18n/messages.ts';
import { cardModel } from './models/card.ts';
import { CardView } from './views/card-view.tsx';

const CARD_SIZE = { w: 8, h: 8 };

export function apply(ctx: PagePluginContext): void {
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
