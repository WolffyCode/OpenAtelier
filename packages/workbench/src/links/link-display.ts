import { type CardState, type OpensLookup, type WorkbenchRuntime } from '@openatelier/client-core';
import type { DisplayText } from '@openatelier/sdk';
import { currentTabState, readTabDisplay } from '../card/tab-display.ts';

const NO_ACCEPTOR_ICON = 'circle-alert';

/** 联动设置里一种场景显示成什么：接收它的组件的卡片类型的名字和图标。 */
export interface KindDisplay {
  readonly title: DisplayText;
  readonly icon: string;
  /** 现在没有组件能接这种场景。 */
  readonly hasAcceptor: boolean;
}

/** 按组件 id 取它的 `opens`。 */
export function opensLookupOf(runtime: WorkbenchRuntime): OpensLookup {
  return (componentId) => runtime.components.get(componentId)?.opens;
}

/** 一种场景在联动设置、连线标签里叫什么；没有组件能接时用场景 id。 */
export function kindDisplay(runtime: WorkbenchRuntime, kind: string): KindDisplay {
  const [acceptor] = runtime.components.acceptorsOf(kind);
  const cardType =
    acceptor === undefined ? undefined : runtime.cardTypes.findByComponent(acceptor.id);
  if (cardType === undefined) {
    return { title: kind, icon: NO_ACCEPTOR_ICON, hasAcceptor: acceptor !== undefined };
  }
  return { title: cardType.title, icon: cardType.icon, hasAcceptor: true };
}

/** 一张卡显示成什么：当前页签的标题和图标，另外还有几个页签。 */
export interface CardDisplay {
  readonly title: DisplayText;
  readonly icon: string;
  readonly otherTabCount: number;
}

/** 一张卡在联动设置、关卡确认里显示成什么。 */
export function cardDisplay(runtime: WorkbenchRuntime, card: CardState): CardDisplay {
  const active = card.tabs.find((tab) => tab.id === card.activeTabId) ?? card.tabs[0];
  const display =
    active === undefined
      ? { title: '', icon: NO_ACCEPTOR_ICON }
      : readTabDisplay(runtime, active, currentTabState(runtime, active));
  return { title: display.title, icon: display.icon, otherTabCount: card.tabs.length - 1 };
}
