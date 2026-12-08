import { defineComponent } from '@openatelier/sdk';
import { webView } from '@openatelier/ui';
import { configMessages } from '../../i18n/config.ts';
import { configModel } from './models/config.ts';
import { ConfigView } from './views/config-view.tsx';

export const configComponent = defineComponent({
  model: configModel,
  views: { web: webView(ConfigView) },
  tab: {
    title: () => configMessages.ref('title'),
    icon: () => 'toggle-left',
    isDirty: () => false,
  },
});
