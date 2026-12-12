import {
  declaredOpenOf,
  type CanvasState,
  type CardState,
  type JumpFeature,
  type OpensLookup,
  type TabState,
} from '@openatelier/client-core';
import { formatMessage, type DisplayText, type TabId } from '@openatelier/sdk';
import { useDisplayText, useText } from '@openatelier/ui';
import {
  tabDisplayNow,
  useTabDisplaySources,
  type TabDisplaySources,
} from '../card/tab-display.ts';
import { canvasMessages } from '../canvas/canvas-messages.ts';
import { canvasKindsOf } from './link-choice.ts';

/** 一个页签有这么多种功能时，提到它的功能要写功能名；只有一种时只写页签名。 */
const MANY_KINDS = 2;

/** 按组件 id 取它的 `opens`。 */
export function opensLookupOf(sources: TabDisplaySources): OpensLookup {
  return (componentId) => sources.components.definition(componentId)?.opens;
}

/** 画布上的这个页签；已经不在了时是 `undefined`。 */
export function tabOf(state: CanvasState, tabId: TabId): TabState | undefined {
  return state.cards.flatMap((card) => card.tabs).find((tab) => tab.id === tabId);
}

// 打开的一方在 opens 里给这种场景写的说法（需求 0152）：同一个场景在不同页签里是不同的动作（点开对话、分叉对话）
function openerSaysOf(
  sources: TabDisplaySources,
  opener: TabState | undefined,
  kind: string,
): DisplayText | undefined {
  const opens =
    opener?.kind === 'content' ? sources.components.definition(opener.component)?.opens : undefined;
  const declared = opens === undefined ? undefined : declaredOpenOf(opens, kind);
  return declared?.target === 'next' ? undefined : declared?.title;
}

/**
 * 一个功能（`opener` 这个页签打开 `kind` 这种场景）在联动面板、连线标签、提示条、关卡确认里叫什么：打开的一方在 `opens`
 * 里写的说法 → 接收它的组件的名字 → 那个组件的卡片类型的名字 →「打开别的内容」。场景 id 是给程序看的，绝不显示。
 */
export function kindTitle(
  sources: TabDisplaySources,
  opener: TabState | undefined,
  kind: string,
): DisplayText {
  const openerSays = openerSaysOf(sources, opener, kind);
  if (openerSays !== undefined) {
    return openerSays;
  }
  const [acceptor] = sources.components.acceptorsOf(kind);
  if (acceptor === undefined) {
    return canvasMessages.ref('linkKindFallback');
  }
  const cardType = sources.cardTypes.findByComponent(acceptor.id);
  return acceptor.name ?? cardType?.title ?? canvasMessages.ref('linkKindFallback');
}

/** 一张卡叫什么：它当前页签的标题（关卡确认里用）。 */
export function cardTitle(sources: TabDisplaySources, card: CardState): DisplayText {
  const active = card.tabs.find((tab) => tab.id === card.activeTabId) ?? card.tabs[0];
  return active === undefined ? '' : tabDisplayNow(sources, active).title;
}

/** 页签显示成什么：标题（别名优先）和图标；改过名（需求 0151）时 `originalTitle` 是原名，没改过是 `null`。 */
export interface TabLook {
  readonly title: string;
  readonly icon: string;
  readonly originalTitle: string | null;
}

/** 按当前语言取页签的标题和图标。 */
export function useTabLook(): (tab: TabState) => TabLook {
  const sources = useTabDisplaySources();
  const display = useDisplayText();
  return (tab) => {
    const shown = tabDisplayNow(sources, tab);
    const originalTitle = shown.alias === null ? null : display(shown.originalTitle);
    return { title: display(shown.title), icon: shown.icon, originalTitle };
  };
}

/** 这个页签在画布上会打开几种东西。 */
export function kindCountOf(sources: TabDisplaySources, tab: TabState): number {
  if (tab.kind !== 'content') {
    return 0;
  }
  return canvasKindsOf(tab, sources.components.definition(tab.component)?.opens ?? {}).length;
}

/** 这个页签提到自己的功能时要不要写功能名（有两种以上功能）。 */
export function hasManyKinds(sources: TabDisplaySources, tab: TabState): boolean {
  return kindCountOf(sources, tab) >= MANY_KINDS;
}

/**
 * 在说明、提示条里怎么提画布上的一个功能：「页签名」；那个页签有两种以上功能时写「页签名」的「功能名」；
 * 页签已经不在了时是空的。
 */
export function useFeatureRef(state: CanvasState): (feature: JumpFeature) => string {
  const sources = useTabDisplaySources();
  const text = useText(canvasMessages);
  const display = useDisplayText();
  const look = useTabLook();
  return (feature) => {
    const tab = tabOf(state, feature.tabId);
    if (tab === undefined) {
      return '';
    }
    const tabRef = formatMessage(text.quoted, { text: look(tab).title });
    if (!hasManyKinds(sources, tab)) {
      return tabRef;
    }
    const kindName = display(kindTitle(sources, tab, feature.kind));
    const kindRef = formatMessage(text.quoted, { text: kindName });
    return formatMessage(text.kindOfTab, { tab: tabRef, kind: kindRef });
  };
}
