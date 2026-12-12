import {
  describeTab,
  tidyTabAlias,
  type CardTypeRegistryService,
  type TabDisplay,
  type TabState,
} from '@openatelier/client-core';
import { formatMessage, type CardTypeDefinition, type DisplayText } from '@openatelier/sdk';
import {
  componentsContract,
  notificationsContract,
  useDisplayText,
  useReadyState,
  type ComponentsApi,
} from '@openatelier/ui';
import { useCallback, useMemo } from 'react';
import { canvasMessages } from '../canvas/canvas-messages.ts';
import { useCanvasRuntime, useCardTypes } from '../canvas/canvas-runtime.ts';
import { useShellService } from '../shell-service.ts';

const FALLBACK_ICON = 'square';
const BLANK_TAB_ICON = 'grid';

// 同一个页签的同一个回调出错只记一次：页签条每次重画都会再算一遍
const reportedFailures = new Set<string>();

/** 算页签怎么显示要的：建好的模型和组件、卡片类型（组件给不出来时顶上）、出错记到哪。 */
export interface TabDisplaySources {
  readonly components: ComponentsApi;
  readonly cardTypes: Pick<CardTypeRegistryService, 'findByComponent'>;
  readonly reportError: (message: string, error: unknown) => void;
}

/** 画布上算页签怎么显示要的那几样。 */
export function useTabDisplaySources(): TabDisplaySources {
  const { cardTypes } = useCanvasRuntime();
  const components = useShellService(componentsContract);
  const { reportError } = useShellService(notificationsContract);
  return useMemo(
    () => ({ components, cardTypes, reportError }),
    [components, cardTypes, reportError],
  );
}

/**
 * 页签条上显示的标题、图标、未保存标记；空白页签由画布给，组件给不出来时用卡片类型的顶上。显示的名字别名优先
 * （需求 0151），画布每个写页签名字的地方都经这里，`originalTitle` 是不看别名的原名。
 */
export function readTabDisplay(
  sources: TabDisplaySources,
  tab: TabState,
  state: unknown,
): TabDisplay {
  if (tab.kind === 'blank') {
    const title = canvasMessages.ref('blankTab');
    return { title, originalTitle: title, alias: null, icon: BLANK_TAB_ICON, isDirty: false };
  }
  const ready = sources.components.model(tab.id);
  const cardType = sources.cardTypes.findByComponent(tab.component);
  return describeTab({
    component: ready?.component,
    state,
    alias: tab.alias,
    fallback: { title: cardType?.title ?? tab.component, icon: cardType?.icon ?? FALLBACK_ICON },
    onError: (callbackName, error) => {
      const key = `${tab.id}:${callbackName}`;
      if (!reportedFailures.has(key)) {
        reportedFailures.add(key);
        sources.reportError(`页签 ${tab.id} 的 ${callbackName} 出错了`, error);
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
export function currentTabState(components: ComponentsApi, tab: TabState): unknown {
  return components.model(tab.id)?.model.getState();
}

/** 页签此刻怎么显示：按它的模型此刻的状态算。 */
export function tabDisplayNow(sources: TabDisplaySources, tab: TabState): TabDisplay {
  return readTabDisplay(sources, tab, currentTabState(sources.components, tab));
}

/** 页签现在怎么显示（标题、图标、未保存标记），跟着页签模型的状态变；页签条和状态栏共用。 */
export function useTabDisplay(tab: TabState): TabDisplay {
  const sources = useTabDisplaySources();
  return readTabDisplay(sources, tab, useReadyState(sources.components, tab.id));
}

/** 拖页签、拖卡时跟着指针的小标签上写的页签名字：按此刻的内容算，翻成当前语言。 */
export function useTabTitleText(): (tab: TabState) => string {
  const sources = useTabDisplaySources();
  const display = useDisplayText();
  return useCallback(
    (tab: TabState) => display(tabDisplayNow(sources, tab).title),
    [sources, display],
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
