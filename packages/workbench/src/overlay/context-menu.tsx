import { PopupMenu } from '@openatelier/ui';
import type { ReactNode } from 'react';
import { useUi, type MenuRequest } from '../ui-store.ts';

function OpenMenu(props: { readonly menu: MenuRequest; readonly onClose: () => void }): ReactNode {
  const { menu, onClose } = props;
  const choose = (id: string): void => {
    const chosen = menu.entries.find((entry) => entry.kind === 'item' && entry.id === id);
    onClose();
    if (chosen?.kind === 'item') {
      chosen.onSelect();
    }
  };
  return (
    <PopupMenu
      label={menu.label}
      entries={menu.entries}
      anchor={menu.anchor}
      opener={menu.opener}
      target={menu.target}
      place={menu.place}
      onChoose={choose}
      onClose={onClose}
    />
  );
}

function menuKey(menu: MenuRequest): string {
  return [menu.anchor.x, menu.anchor.y, menu.label].join(',');
}

/** 外壳的菜单（右键菜单、「⋯」、浮岛上的菜单）：同一时间最多一个，内容由打开它的地方给，由公共的弹出菜单画（需求 0075）。 */
export function ContextMenu(): ReactNode {
  const menu = useUi((state) => state.menu);
  const closeMenu = useUi((state) => state.closeMenu);
  if (menu === null) {
    return null;
  }
  // 换了一个菜单（位置或内容变了）就整个重来，亮着的项、位置都从头算
  return <OpenMenu key={menuKey(menu)} menu={menu} onClose={closeMenu} />;
}
