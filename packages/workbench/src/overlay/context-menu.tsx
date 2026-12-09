import { PopupMenu } from '@openatelier/ui';
import { useRef, type ReactNode } from 'react';
import { playIslandPopover } from '../island/island-motion.ts';
import { useUi, useUiStore, type MenuRequest } from '../ui-store.ts';

/**
 * 从浮岛弹出的菜单开的时候从浮岛长出来、关的时候缩回去（需求 0196）。关：先让菜单不接操作、播完缩回去，
 * 再从 ui-store 里拿掉；播的时候已经换成别的菜单了（比如右键了一张卡）就不动 ui-store，免得把新菜单关掉。
 */
function useIslandMenuMotion(menu: MenuRequest): {
  readonly onOpened: (element: HTMLElement) => void;
  readonly close: () => void;
  readonly isClosing: () => boolean;
} {
  const ui = useUiStore();
  const elementRef = useRef<HTMLElement | null>(null);
  const isClosingRef = useRef(false);
  const edge = menu.growFromEdge;
  const closeNow = (): void => {
    if (ui.getState().menu === menu) {
      ui.getState().closeMenu();
    }
  };
  const onOpened = (element: HTMLElement): void => {
    elementRef.current = element;
    if (edge !== undefined) {
      playIslandPopover(element, edge, true);
    }
  };
  const close = (): void => {
    const element = elementRef.current;
    if (isClosingRef.current) {
      return;
    }
    isClosingRef.current = true;
    if (edge === undefined || element === null) {
      closeNow();
      return;
    }
    element.inert = true;
    playIslandPopover(element, edge, false).addEventListener('finish', closeNow);
  };
  return { onOpened, close, isClosing: () => isClosingRef.current };
}

function OpenMenu(props: { readonly menu: MenuRequest }): ReactNode {
  const { menu } = props;
  const { onOpened, close, isClosing } = useIslandMenuMotion(menu);
  const choose = (id: string): void => {
    if (isClosing()) {
      return;
    }
    const chosen = menu.entries.find((entry) => entry.kind === 'item' && entry.id === id);
    close();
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
      onOpened={onOpened}
      onChoose={choose}
      onClose={close}
    />
  );
}

// 每次 openMenu 都是一个新菜单：哪怕位置、内容都跟上一个一样（比如缩回浮岛的半路又点开），也整个重来
const menuKeys = new WeakMap<MenuRequest, number>();
let lastMenuKey = 0;

function menuKey(menu: MenuRequest): number {
  const known = menuKeys.get(menu);
  if (known !== undefined) {
    return known;
  }
  lastMenuKey += 1;
  menuKeys.set(menu, lastMenuKey);
  return lastMenuKey;
}

/** 外壳的菜单（右键菜单、「⋯」、浮岛上的菜单）：同一时间最多一个，内容由打开它的地方给，由公共的弹出菜单画（需求 0075）。 */
export function ContextMenu(): ReactNode {
  const menu = useUi((state) => state.menu);
  if (menu === null) {
    return null;
  }
  return <OpenMenu key={menuKey(menu)} menu={menu} />;
}
