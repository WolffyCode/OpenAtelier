import { Icon, joinClassNames } from '@openatelier/ui';
import { useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { useUi, type MenuEntry, type MenuRequest } from '../ui-store.ts';
import styles from './overlay.module.css';
import { fitIntoWindow } from './popover-position.ts';
import { useDismiss } from './use-dismiss.ts';

const MENU_ROLE = 'menu';
const ITEM_ROLE = 'menuitem';
const PLAIN_BUTTON = 'button';
const STEP_BY_KEY: Readonly<Record<string, number>> = { ArrowDown: 1, ArrowUp: -1 };

type MenuItem = Extract<MenuEntry, { kind: 'item' }>;

function selectableIndexes(entries: readonly MenuEntry[]): number[] {
  return entries.flatMap((entry, index) =>
    entry.kind === 'item' && entry.isDisabled !== true ? [index] : [],
  );
}

function MenuRow(props: {
  readonly entry: MenuEntry;
  readonly isHot: boolean;
  readonly onChoose: (item: MenuItem) => void;
}): ReactNode {
  const { entry } = props;
  if (entry.kind === 'heading') {
    return <div className={styles.menuHeading}>{entry.label}</div>;
  }
  if (entry.kind === 'separator') {
    return <div className={styles.separator} />;
  }
  return (
    <button
      type={PLAIN_BUTTON}
      role={ITEM_ROLE}
      className={styles.menuItem}
      data-hot={props.isHot}
      disabled={entry.isDisabled === true}
      onClick={() => props.onChoose(entry)}
    >
      <span className={styles.menuIcon}>
        {entry.icon === undefined ? null : <Icon name={entry.icon} size={14} />}
      </span>
      <span className={styles.menuLabel}>{entry.label}</span>
      {entry.meta === undefined ? null : <span className={styles.menuMeta}>{entry.meta}</span>}
    </button>
  );
}

function OpenMenu(props: { readonly menu: MenuRequest; readonly onClose: () => void }): ReactNode {
  const { menu, onClose } = props;
  const ref = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState({ left: menu.anchor.x, top: menu.anchor.y });
  const selectable = selectableIndexes(menu.entries);
  const [hotIndex, setHotIndex] = useState(selectable[0] ?? -1);
  useDismiss(ref, onClose);
  useLayoutEffect(() => {
    const element = ref.current;
    if (element === null) {
      return;
    }
    setPosition(
      fitIntoWindow(menu.anchor, { width: element.offsetWidth, height: element.offsetHeight }),
    );
    element.focus();
  }, [menu.anchor]);
  const choose = (item: MenuItem): void => {
    onClose();
    item.onSelect();
  };
  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    const step = STEP_BY_KEY[event.key];
    if (step !== undefined && selectable.length > 0) {
      event.preventDefault();
      const current = selectable.indexOf(hotIndex);
      const next = selectable[(current + step + selectable.length) % selectable.length];
      setHotIndex(next ?? -1);
      return;
    }
    const hot = menu.entries[hotIndex];
    if (event.key === 'Enter' && hot?.kind === 'item') {
      event.preventDefault();
      choose(hot);
    }
  };
  return (
    <div
      ref={ref}
      role={MENU_ROLE}
      aria-label={menu.label}
      tabIndex={-1}
      className={joinClassNames(styles.popover, styles.menu)}
      style={position}
      onKeyDown={handleKeyDown}
      onContextMenu={(event) => event.preventDefault()}
    >
      <div className={styles.menuList}>
        {menu.entries.map((entry, index) => (
          <MenuRow
            key={entry.kind === 'item' ? entry.id : `${entry.kind}-${index}`}
            entry={entry}
            isHot={index === hotIndex}
            onChoose={choose}
          />
        ))}
      </div>
    </div>
  );
}

function menuKey(menu: MenuRequest): string {
  return [menu.anchor.x, menu.anchor.y, menu.label].join(',');
}

/** 右键菜单和加号菜单：同一时间最多一个，内容由打开它的地方给。 */
export function ContextMenu(): ReactNode {
  const menu = useUi((state) => state.menu);
  const closeMenu = useUi((state) => state.closeMenu);
  if (menu === null) {
    return null;
  }
  // 换了一个菜单（位置或内容变了）就整个重来，热点行、位置都从头算
  return <OpenMenu key={menuKey(menu)} menu={menu} onClose={closeMenu} />;
}
