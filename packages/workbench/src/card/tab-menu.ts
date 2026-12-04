import type { TabState } from '@openatelier/client-core';
import { useText } from '@openatelier/ui';
import { useCallback, type MouseEvent } from 'react';
import { useLinks } from '../links/link-store.ts';
import { messages } from '../messages.ts';
import { useUi, type MenuEntry } from '../ui-store.ts';
import type { CardActions } from './card-actions.ts';

const LINK_ICON = 'link';
const CLOSE_ICON = 'x';
const LINKS_ENTRY_ID = 'tab-links';
const CLOSE_ENTRY_ID = 'tab-close';

/** 页签的右键菜单：「联动设置…」只管这一个页签（空白页签不会打开东西，没有这一项），以及「关闭页签」。 */
export function useTabMenu(
  tab: TabState,
  actions: CardActions,
): (event: MouseEvent<HTMLElement>) => void {
  const text = useText(messages);
  const openMenu = useUi((state) => state.openMenu);
  const openPanel = useLinks((state) => state.openPanel);
  return useCallback(
    (event: MouseEvent<HTMLElement>) => {
      // 标题栏自己也有右键菜单，页签上点的不往上传
      event.preventDefault();
      event.stopPropagation();
      const linkEntries: MenuEntry[] =
        tab.kind === 'content'
          ? [
              {
                kind: 'item',
                id: LINKS_ENTRY_ID,
                label: text.linksTabSettings,
                icon: LINK_ICON,
                onSelect: () => openPanel({ kind: 'tab', tabId: tab.id }),
              },
            ]
          : [];
      openMenu({
        anchor: { x: event.clientX, y: event.clientY },
        label: text.closeTab,
        entries: [
          ...linkEntries,
          {
            kind: 'item',
            id: CLOSE_ENTRY_ID,
            label: text.closeTab,
            icon: CLOSE_ICON,
            onSelect: () => actions.closeTab(tab),
          },
        ],
      });
    },
    [tab, actions, text, openMenu, openPanel],
  );
}
