import { defineCardType, defineComponent } from '@openatelier/sdk';
import { webView } from '@openatelier/ui';
import { messages } from '../../i18n/messages.ts';
import { echoCardModel } from './models/echo-card.ts';
import type { EchoCardLinks } from './views/echo-card-links.ts';
import { echoCardViewOf } from './views/echo-card-view.tsx';

const ICON = 'clipboard';

/** 回声卡这个组件；视图要用 `apply` 里拿到的门面和口子，所以在 `apply` 里按它们现做。 */
export function echoCardComponentOf(links: EchoCardLinks) {
  return defineComponent({
    model: echoCardModel,
    views: { web: webView(echoCardViewOf(links)) },
    tab: { title: () => messages.ref('echoCard'), icon: () => ICON, isDirty: () => false },
  });
}

/** 回声卡这种卡片，跟源清单 `contributes.cardTypes` 那一条一样。 */
export const echoCardType = defineCardType({
  id: echoCardModel.type,
  title: messages.ref('echoCard'),
  icon: ICON,
  color: 'blue',
  defaultSize: { w: 6, h: 4 },
  component: echoCardModel.type,
});
