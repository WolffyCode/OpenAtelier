import { storageContract } from '@openatelier/sdk';
import type { CardState } from '@openatelier/client-core';
import type { TabId } from '@openatelier/sdk';
import { componentsContract, useIsReadOnly, type ContentSize } from '@openatelier/ui';
import type { ReactNode } from 'react';
import { useCanvasUi } from '../canvas/canvas-ui-store.ts';
import { useShellService } from '../shell-service.ts';
import { BlankTabBody } from './blank-tab.tsx';

/** 画布上一张卡的内容区：空白页签画宫格，内容页签画它的内容。 */
export function TabBody(props: {
  readonly card: CardState;
  readonly tabId: TabId;
  readonly size: ContentSize;
}): ReactNode {
  const { card, tabId, size } = props;
  const isFocused = useCanvasUi((state) => state.focusedCardId === card.id);
  const components = useShellService(componentsContract);
  const isReadOnly = useIsReadOnly(useShellService(storageContract));
  const tab = card.tabs.find((each) => each.id === tabId);
  // 空白页签没有模型，内容区是外壳自己画的宫格
  if (tab?.kind === 'blank') {
    return <BlankTabBody tabId={tabId} />;
  }
  return components.render(tabId, { size, isFocused, isReadOnly });
}
