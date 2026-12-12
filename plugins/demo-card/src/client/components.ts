import { defineCardType, defineComponent } from '@openatelier/sdk';
import { webView } from '@openatelier/ui';
import { messages } from '../../i18n/messages.ts';
import { demoCardModel } from './models/demo-card.ts';
import type { DemoCardLinks } from './views/demo-card-links.ts';
import { demoCardViewOf } from './views/demo-card-view.tsx';

const ICON = 'square-dashed';

/** 演示卡这个组件；视图要用 `apply` 里拿到的门面和口子，所以在 `apply` 里按它们现做。 */
export function demoCardComponentOf(links: DemoCardLinks) {
  return defineComponent({
    model: demoCardModel,
    views: { web: webView(demoCardViewOf(links)) },
    tab: { title: () => messages.ref('demoCard'), icon: () => ICON, isDirty: () => false },
  });
}

/** 演示卡这种卡片，跟源清单 `contributes.cardTypes` 那一条一样。 */
export const demoCardType = defineCardType({
  id: demoCardModel.type,
  title: messages.ref('demoCard'),
  icon: ICON,
  color: 'blue',
  defaultSize: { w: 6, h: 4 },
  component: demoCardModel.type,
});
