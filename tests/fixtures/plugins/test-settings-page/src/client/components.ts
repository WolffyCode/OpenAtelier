import { defineComponent } from '@openatelier/sdk';
import { webView } from '@openatelier/ui';
import { messages } from '../../i18n/messages.ts';
import { hostModel, labelModelOf } from './models/label.ts';
import { HostView } from './views/host-view.tsx';
import { labelViewOf } from './views/label-view.tsx';

const ICON = 'sliders';
const isNeverDirty = (): boolean => false;

type TitleKey = 'notes' | 'sync' | 'firstSection' | 'secondSection';
type BodyKey = 'notesBody' | 'syncBody' | 'firstSectionBody' | 'secondSectionBody';

function labelComponentOf(type: string, titleKey: TitleKey, bodyKey: BodyKey) {
  return defineComponent({
    model: labelModelOf(type),
    views: { web: webView(labelViewOf(bodyKey)) },
    tab: { title: () => messages.ref(titleKey), icon: () => ICON, isDirty: isNeverDirty },
  });
}

/** 清单 `contributes.settingsTabs` 里各条的 `content`：组件组的页、它的子页、插进它的两节，加主机组的页。 */
export const settingsComponents = [
  labelComponentOf('alice.test-settings-page/notes', 'notes', 'notesBody'),
  labelComponentOf('alice.test-settings-page/sync', 'sync', 'syncBody'),
  labelComponentOf('alice.test-settings-page/first-section', 'firstSection', 'firstSectionBody'),
  labelComponentOf('alice.test-settings-page/second-section', 'secondSection', 'secondSectionBody'),
  defineComponent({
    model: hostModel,
    views: { web: webView(HostView) },
    tab: { title: () => messages.ref('host'), icon: () => 'server', isDirty: isNeverDirty },
  }),
];
