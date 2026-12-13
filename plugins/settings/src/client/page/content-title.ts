import { createTabId, describeTab, tabCallbackReporter } from '@openatelier/sdk';
import type { DisplayText, TabId } from '@openatelier/sdk';
import type { SettingsLayer } from '../registry/settings-page.ts';
import { useReadyComponent, useReadyState } from '@openatelier/ui';
import { useSettingsRuntime } from './settings-runtime.ts';

const FALLBACK_ICON = 'square';

/**
 * 设置里一张卡叫什么（需求 0273）：组件按此刻的状态给的标题，给不出来用组件 id；组件的回调出错同一个回调只记一次。写读屏的名字用。
 * 设置里的卡都是不在画布上的组件，没有卡片类型（0269 搬进插件时去掉了按卡片类型找名字那一步）。
 */
export function useContentTitle(contentId: TabId, componentId: string): DisplayText {
  const { components, notifications } = useSettingsRuntime().facades;
  const { reportError } = notifications;
  const ready = useReadyComponent(components, contentId);
  const state = useReadyState(components, contentId);
  return describeTab({
    component: ready?.component,
    state,
    fallback: { title: componentId, icon: FALLBACK_ICON },
    onError: tabCallbackReporter(contentId, reportError),
  }).title;
}

// 页、子页的层用登记表里的名字；往下开的层用它的内容按状态给的标题
const NO_CONTENT = { contentId: createTabId(), component: '' };

/** 这一层叫什么（需求 0270）：目录条、层的读屏名字都用它。 */
export function useLayerTitle(layer: SettingsLayer): DisplayText {
  const { registry } = useSettingsRuntime();
  const content = layer.contents[0] ?? NO_CONTENT;
  const contentTitle = useContentTitle(content.contentId, content.component);
  if (layer.entryId === undefined) {
    return contentTitle;
  }
  return registry.get(layer.entryId)?.title ?? layer.entryId;
}
