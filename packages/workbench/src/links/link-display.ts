import {
  type CardState,
  type OpensLookup,
  type TabState,
  type WorkbenchRuntime,
} from '@openatelier/client-core';
import { formatMessage, type DisplayText } from '@openatelier/sdk';
import { useDisplayText, useText } from '@openatelier/ui';
import { currentTabState, readTabDisplay } from '../card/tab-display.ts';
import { messages } from '../messages.ts';
import { useWorkbench } from '../workbench-context.ts';
import { canvasKindsOf } from './link-choice.ts';

/** 一个页签有这么多种功能时，提到它的功能要写功能名；只有一种时只写页签名。 */
const MANY_KINDS = 2;

/** 按组件 id 取它的 `opens`。 */
export function opensLookupOf(runtime: WorkbenchRuntime): OpensLookup {
  return (componentId) => runtime.components.get(componentId)?.opens;
}

/**
 * 一种场景（功能）在联动面板、连线标签、提示条、关卡确认里叫什么：接收它的组件的名字，没有就用那个组件的卡片类型的名字，
 * 都没有（或者没有组件能接）就叫「打开别的内容」。场景 id 是给程序看的，绝不显示。
 */
export function kindTitle(runtime: WorkbenchRuntime, kind: string): DisplayText {
  const [acceptor] = runtime.components.acceptorsOf(kind);
  if (acceptor === undefined) {
    return messages.ref('linkKindFallback');
  }
  const cardType = runtime.cardTypes.findByComponent(acceptor.id);
  return acceptor.name ?? cardType?.title ?? messages.ref('linkKindFallback');
}

/** 一张卡叫什么：它当前页签的标题（关卡确认里用）。 */
export function cardTitle(runtime: WorkbenchRuntime, card: CardState): DisplayText {
  const active = card.tabs.find((tab) => tab.id === card.activeTabId) ?? card.tabs[0];
  return active === undefined
    ? ''
    : readTabDisplay(runtime, active, currentTabState(runtime, active)).title;
}

/** 页签显示成什么：标题（别名优先）和图标。 */
export interface TabLook {
  readonly title: string;
  readonly icon: string;
}

/** 按当前语言取页签的标题和图标。 */
export function useTabLook(): (tab: TabState) => TabLook {
  const { runtime } = useWorkbench();
  const display = useDisplayText();
  return (tab) => {
    const shown = readTabDisplay(runtime, tab, currentTabState(runtime, tab));
    return { title: display(shown.title), icon: shown.icon };
  };
}

/** 这个页签在画布上会打开几种东西。 */
export function kindCountOf(runtime: WorkbenchRuntime, tab: TabState): number {
  if (tab.kind !== 'content') {
    return 0;
  }
  return canvasKindsOf(runtime.components.get(tab.component)?.opens ?? {}).length;
}

/**
 * 在说明、提示条里怎么提一个功能：「页签名」；那个页签有两种以上功能时写「页签名」的「功能名」。
 */
export function useKindRef(): (tab: TabState, kind: string) => string {
  const { runtime } = useWorkbench();
  const text = useText(messages);
  const display = useDisplayText();
  const look = useTabLook();
  return (tab, kind) => {
    const tabRef = formatMessage(text.quoted, { text: look(tab).title });
    if (kindCountOf(runtime, tab) < MANY_KINDS) {
      return tabRef;
    }
    const kindRef = formatMessage(text.quoted, { text: display(kindTitle(runtime, kind)) });
    return formatMessage(text.kindOfTab, { tab: tabRef, kind: kindRef });
  };
}

/** 这个页签提到自己的功能时要不要写功能名（有两种以上功能）。 */
export function hasManyKinds(runtime: WorkbenchRuntime, tab: TabState): boolean {
  return kindCountOf(runtime, tab) >= MANY_KINDS;
}
