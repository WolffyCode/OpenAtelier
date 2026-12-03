import type { CardState } from '@openatelier/client-core';
import { formatMessage, type CardTypeDefinition } from '@openatelier/sdk';
import { useDisplayText, useText } from '@openatelier/ui';
import { useCallback } from 'react';
import { useCanvasEnvironment } from '../canvas/canvas-environment.ts';
import { messages } from '../messages.ts';
import { useCardTypes } from '../runtime-hooks.ts';
import { useUi, type MenuEntry } from '../ui-store.ts';
import { useWorkbench } from '../workbench-context.ts';
import type { CardActions } from './card-actions.ts';
import { currentTabState, readTabDisplay } from './tab-display.ts';

/** 打开卡片的菜单（标题栏右键、加号按钮）：加一个页签，以及当前页签的组件加进来的菜单项。 */
export function useCardMenu(
  card: CardState,
  actions: CardActions,
): (anchor: { x: number; y: number }) => void {
  const { runtime } = useWorkbench();
  const { canvasId } = useCanvasEnvironment();
  const cardTypes = useCardTypes();
  const text = useText(messages);
  const display = useDisplayText();
  const openMenu = useUi((state) => state.openMenu);
  return useCallback(
    (anchor: { x: number; y: number }) => {
      const activeTab = card.tabs.find((tab) => tab.id === card.activeTabId);
      const title =
        activeTab === undefined
          ? ''
          : display(readTabDisplay(runtime, activeTab, currentTabState(runtime, activeTab)).title);
      const addTabEntries = cardTypes.map((cardType: CardTypeDefinition): MenuEntry => ({
        kind: 'item',
        id: `add:${cardType.id}`,
        label: display(cardType.title),
        icon: cardType.icon,
        onSelect: () =>
          actions.run(
            runtime.addTabFromType({ canvasId, cardId: card.id, cardTypeId: cardType.id }),
          ),
      }));
      const content = activeTab === undefined ? undefined : runtime.tabContent(activeTab.id);
      const componentEntries: MenuEntry[] =
        content?.status === 'ready'
          ? content.component.menus.map((menu) => ({
              kind: 'item',
              id: `component:${menu.id}`,
              label: display(menu.title),
              onSelect: () => actions.run(content.model.dispatch(menu.command, menu.input)),
            }))
          : [];
      const emptyEntry: MenuEntry = {
        kind: 'item',
        id: 'no-card-types',
        label: text.noCardTypes,
        isDisabled: true,
        onSelect: () => undefined,
      };
      openMenu({
        anchor,
        label: text.addTab,
        entries: [
          { kind: 'heading', label: formatMessage(text.addTabHeading, { title }) },
          ...(addTabEntries.length === 0 ? [emptyEntry] : addTabEntries),
          ...(componentEntries.length === 0
            ? []
            : [{ kind: 'separator' as const }, ...componentEntries]),
        ],
      });
    },
    [card, actions, runtime, canvasId, cardTypes, text, display, openMenu],
  );
}
