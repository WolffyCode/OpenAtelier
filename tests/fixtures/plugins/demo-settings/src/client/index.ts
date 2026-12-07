import {
  defineComponent,
  defineSettingsTab,
  type ComponentDefinition,
  type CommandSpecs,
  type ModelDefinition,
  type Context,
  type SettingsTabDefinition,
} from '@openatelier/sdk';
import { webView } from '@openatelier/ui';
import { messages } from '../../i18n/messages.ts';
import { LEVEL_KIND, levelModel } from './models/level.ts';
import { configuredToggleModel, createToggleModel } from './models/toggle.ts';
import { createToggleView, FragileView, LevelView } from './views/demo-settings-views.tsx';

/** 要等组件和设置页签的登记表就绪。 */
export const inject = ['components', 'settingsTabs', 'config'];

const ICON = 'flask-conical';

function toggleCard<State extends { isOn: boolean }, Specs extends CommandSpecs>(
  model: ModelDefinition<State, Specs>,
  titleKey: 'single' | 'left' | 'top',
): ComponentDefinition {
  return defineComponent({
    model,
    views: { web: webView(createToggleView(titleKey)) },
    tab: { title: () => messages.ref(titleKey), icon: () => ICON, isDirty: () => false },
  });
}

const single = toggleCard(configuredToggleModel, 'single');
const left = toggleCard(createToggleModel('alice.demo-settings/left'), 'left');
const top = toggleCard(createToggleModel('alice.demo-settings/top'), 'top');
const fragile = defineComponent({
  model: createToggleModel('alice.demo-settings/fragile'),
  views: { web: webView(FragileView) },
  tab: { title: () => messages.ref('fragile'), icon: () => ICON, isDirty: () => false },
});
const level = defineComponent({
  model: levelModel,
  views: { web: webView(LevelView) },
  tab: {
    title: ({ path }) => (path.length === 0 ? messages.ref('nested') : path.join('')),
    icon: () => ICON,
    isDirty: () => false,
  },
  opens: { [LEVEL_KIND]: { target: 'next', width: 'detail' } },
  accepts: [LEVEL_KIND],
});

const tabs: readonly SettingsTabDefinition[] = [
  // 最少的写法：一张卡
  defineSettingsTab({
    id: 'alice.demo-settings/single-tab',
    title: messages.ref('single'),
    icon: 'braces',
    color: 'purple',
    columns: [{ width: 'form', components: [single.id] }],
  }),
  // 点一项往右开，点开页签先停在 A
  defineSettingsTab({
    id: 'alice.demo-settings/nested-tab',
    title: messages.ref('nested'),
    icon: 'layers',
    color: 'orange',
    columns: [{ width: 'list', components: [level.id] }],
    initialPath: () => [{ kind: LEVEL_KIND, target: { path: ['A'] } }],
  }),
  // 自己摆：左右两列，右边一列上下两张
  defineSettingsTab({
    id: 'alice.demo-settings/layout-tab',
    title: messages.ref('layout'),
    icon: 'kanban',
    color: 'pink',
    columns: [
      { width: 'detail', components: [left.id] },
      { width: 'form', components: [top.id, fragile.id] },
    ],
  }),
];

/** 登记三种写法的设置页签；插件卸掉时登记自动撤掉。 */
export function apply(ctx: Context): void {
  for (const component of [single, left, top, fragile, level]) {
    ctx.components.register(component);
  }
  for (const tab of tabs) {
    ctx.settingsTabs.register(tab);
  }
}
