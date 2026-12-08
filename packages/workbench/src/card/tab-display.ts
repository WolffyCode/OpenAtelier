import {
  describeTab,
  tidyTabAlias,
  type TabDisplay,
  type TabState,
  type WorkbenchRuntime,
} from '@openatelier/client-core';
import { formatMessage, type DisplayText } from '@openatelier/sdk';
import { cardColorValue } from '@openatelier/ui';
import { useCallback, useSyncExternalStore } from 'react';
import { messages } from '../messages.ts';
import { useTabContent } from '../runtime-hooks.ts';
import { useWorkbench } from '../workbench-context.ts';

const FALLBACK_ICON = 'square';
const BLANK_TAB_ICON = 'layout-grid';

// 同一个页签的同一个回调出错只记一次：页签条每次重画都会再算一遍
const reportedFailures = new Set<string>();

/**
 * 页签条上显示的标题、图标、未保存标记；空白页签由外壳给，组件给不出来时用卡片类型的顶上。显示的名字别名优先
 * （需求 0151），外壳每个写页签名字的地方都经这里，`originalTitle` 是不看别名的原名。
 */
export function readTabDisplay(
  runtime: WorkbenchRuntime,
  tab: TabState,
  state: unknown,
): TabDisplay {
  if (tab.kind === 'blank') {
    const title = messages.ref('blankTab');
    return { title, originalTitle: title, alias: null, icon: BLANK_TAB_ICON, isDirty: false };
  }
  const content = runtime.tabContent(tab.id);
  const cardType = runtime.cardTypes.findByComponent(tab.component);
  return describeTab({
    component: content?.status === 'ready' ? content.component : undefined,
    state,
    alias: tab.alias,
    fallback: { title: cardType?.title ?? tab.component, icon: cardType?.icon ?? FALLBACK_ICON },
    onError: (callbackName, error) => {
      const key = `${tab.id}:${callbackName}`;
      if (!reportedFailures.has(key)) {
        reportedFailures.add(key);
        runtime.reportError(`页签 ${tab.id} 的 ${callbackName} 出错了`, error);
      }
    },
  });
}

/**
 * 原地改名的输入框里填完，要存的别名（需求 0151）：去掉前后空白；空的、跟原名一样的是 `null`，去掉别名；超过上限的
 * 截到上限（输入框的字数上限只拦再打字，拦不住一开始填进去的长原名）。原名是此刻界面语言下显示的那个字。
 */
export function aliasFromInput(input: string, originalTitle: string): string | null {
  return input.trim() === originalTitle ? null : tidyTabAlias(input);
}

/** 悬停在页签上看到的字：改过名的写「别名（原名：…）」，没改过就是名字本身。 */
export function tabHoverText(
  tabDisplay: TabDisplay,
  format: { readonly display: (text: DisplayText) => string; readonly aliasHover: string },
): string {
  const title = format.display(tabDisplay.title);
  if (tabDisplay.alias === null) {
    return title;
  }
  return formatMessage(format.aliasHover, {
    alias: title,
    original: format.display(tabDisplay.originalTitle),
  });
}

/** 页签现在的状态（模型没建好时是 `undefined`）。 */
export function currentTabState(runtime: WorkbenchRuntime, tab: TabState): unknown {
  const content = runtime.tabContent(tab.id);
  return content?.status === 'ready' ? content.model.getState() : undefined;
}

function noSubscription(): () => void {
  return () => undefined;
}

// 页签模型的状态变了就重画：标题、图标、未保存标记都可能跟着变
function useTabState(tab: TabState): unknown {
  const content = useTabContent(tab.id);
  const model = content?.status === 'ready' ? content.model : undefined;
  const subscribe = useCallback(
    (listener: () => void) => (model === undefined ? noSubscription() : model.subscribe(listener)),
    [model],
  );
  return useSyncExternalStore(subscribe, () => model?.getState());
}

/** 页签现在怎么显示（标题、图标、未保存标记），跟着页签模型的状态变；页签条和状态栏共用。 */
export function useTabDisplay(tab: TabState): TabDisplay {
  const { runtime } = useWorkbench();
  return readTabDisplay(runtime, tab, useTabState(tab));
}

// 空白页签、卡片类型没登记时用的灰色
const UNTYPED_COLOR = 'var(--oa-outline)';

/** 页签的颜色：它的卡片类型的颜色（CSS 值），状态栏的小方块和缩略图都按它画；空白页签、类型没登记时是灰的。 */
export function tabColorOf(runtime: WorkbenchRuntime, tab: TabState): string {
  if (tab.kind === 'blank') {
    return UNTYPED_COLOR;
  }
  const cardType = runtime.cardTypes.findByComponent(tab.component);
  return cardType === undefined ? UNTYPED_COLOR : cardColorValue(cardType.color);
}
