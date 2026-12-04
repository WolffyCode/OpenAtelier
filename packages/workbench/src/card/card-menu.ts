import type { CardState } from '@openatelier/client-core';
import { useDisplayText, useText } from '@openatelier/ui';
import { useCallback } from 'react';
import { messages } from '../messages.ts';
import { useUi, type MenuEntry } from '../ui-store.ts';
import { useWorkbench } from '../workbench-context.ts';
import type { CardActions } from './card-actions.ts';

const ICON_PLUS = 'plus';
const NEW_TAB_ENTRY_ID = 'new-tab';

/** 标题栏右键的菜单：「新增页签」，以及当前页签的组件加进来的菜单项。 */
export function useCardMenu(
  card: CardState,
  actions: CardActions,
): (anchor: { x: number; y: number }) => void {
  const { runtime } = useWorkbench();
  const text = useText(messages);
  const display = useDisplayText();
  const openMenu = useUi((state) => state.openMenu);
  return useCallback(
    (anchor: { x: number; y: number }) => {
      const content = runtime.tabContent(card.activeTabId);
      const componentEntries: MenuEntry[] =
        content?.status === 'ready'
          ? content.component.menus.map((menu) => ({
              kind: 'item',
              id: `component:${menu.id}`,
              label: display(menu.title),
              onSelect: () => actions.run(content.model.dispatch(menu.command, menu.input)),
            }))
          : [];
      openMenu({
        anchor,
        label: text.cardMenuHeading,
        entries: [
          {
            kind: 'item',
            id: NEW_TAB_ENTRY_ID,
            label: text.newTab,
            icon: ICON_PLUS,
            onSelect: () => actions.addBlankTab(card),
          },
          ...(componentEntries.length === 0
            ? []
            : [{ kind: 'separator' as const }, ...componentEntries]),
        ],
      });
    },
    [card, actions, runtime, text, display, openMenu],
  );
}
