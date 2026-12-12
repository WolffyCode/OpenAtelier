import {
  describeTab,
  tidyTabAlias,
  type TabDisplay,
  type TabState,
} from '@openatelier/client-core';
import { formatMessage, type CardTypeDefinition, type DisplayText } from '@openatelier/sdk';
import { useDisplayText } from '@openatelier/ui';
import { useCallback, useSyncExternalStore } from 'react';
import { messages } from '../messages.ts';
import { useCardTypes, useTabContent } from '../runtime-hooks.ts';
import { useWorkbench, type KernelRuntime } from '../workbench-context.ts';

const FALLBACK_ICON = 'square';
const BLANK_TAB_ICON = 'grid';

// 同一个页签的同一个回调出错只记一次：页签条每次重画都会再算一遍
const reportedFailures = new Set<string>();

/**
 * 页签条上显示的标题、图标、未保存标记；空白页签由外壳给，组件给不出来时用卡片类型的顶上。显示的名字别名优先
 * （需求 0151），外壳每个写页签名字的地方都经这里，`originalTitle` 是不看别名的原名。
 */
export function readTabDisplay(runtime: KernelRuntime, tab: TabState, state: unknown): TabDisplay {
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
export function currentTabState(runtime: KernelRuntime, tab: TabState): unknown {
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

/** 拖页签、拖卡时跟着指针的小标签上写的页签名字：按此刻的内容算，翻成当前语言。 */
export function useTabTitleText(): (tab: TabState) => string {
  const { runtime } = useWorkbench();
  const display = useDisplayText();
  return useCallback(
    (tab: TabState) => display(readTabDisplay(runtime, tab, currentTabState(runtime, tab)).title),
    [runtime, display],
  );
}

/** 页签的卡片类型：外壳给的空白页签没有类型。 */
export function useTabCardType(tab: TabState): CardTypeDefinition | undefined {
  const cardTypes = useCardTypes();
  if (tab.kind !== 'content') {
    return undefined;
  }
  return cardTypes.find((cardType) => cardType.component === tab.component);
}
