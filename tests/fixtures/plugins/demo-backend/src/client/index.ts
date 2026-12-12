import { defineComponent, type Context } from '@openatelier/sdk';
import { webView } from '@openatelier/ui';
import { messages } from '../../i18n/messages.ts';
import { counterModel } from './models/counter.ts';
import { CounterView } from './views/counter-view.tsx';

const counter = defineComponent({
  model: counterModel,
  views: { web: webView(CounterView) },
  defaultSize: { w: 10, h: 8 },
  tab: { title: () => messages.ref('title'), icon: () => 'calculator', isDirty: () => false },
});

/** 跟出厂插件一样经公共登记表装上前端卡。 */
export function apply(ctx: Context): void {
  ctx.components.register(counter);
}
