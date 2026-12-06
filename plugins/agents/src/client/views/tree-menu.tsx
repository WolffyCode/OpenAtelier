import { formatMessage } from '@openatelier/sdk';
import { shortcutPopupProps, useText } from '@openatelier/ui';
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
} from 'react';
import { treeMessages } from '../../../i18n/tree-messages.ts';
import { keyActionOf, MENU_KEYS, menuLetterOf } from '../models/tree-keys.ts';
import type { TreeMenuEntry, TreeMenuItemId } from '../models/tree-menus.ts';
import styles from './tree.module.css';

type MenuItem = Extract<TreeMenuEntry, { readonly kind: 'item' }>;
type MessageKey = keyof ReturnType<typeof treeMessages.pick>;

const LABEL_KEYS: Readonly<Record<TreeMenuItemId, MessageKey>> = {
  openConversation: 'menuOpenConversation',
  openConversationInNewCard: 'menuOpenConversationInNewCard',
  renameConversation: 'menuRenameConversation',
  archiveConversation: 'menuArchiveConversation',
  unarchiveConversation: 'menuUnarchiveConversation',
  viewArchived: 'menuViewArchived',
  stopConversation: 'menuStopConversation',
  newConversationHere: 'menuNewConversationHere',
  removeProject: 'menuRemoveProject',
  addProject: 'menuAddProject',
  expandAllProjects: 'menuExpandAllProjects',
  collapseAllProjects: 'menuCollapseAllProjects',
  newConversation: 'menuNewConversation',
};

const MENU_ROLE = 'menu';
const ITEM_ROLE = 'menuitem';
const PLAIN_BUTTON = 'button';
const EDGE_MARGIN = 6;

function itemsOf(entries: readonly TreeMenuEntry[]): MenuItem[] {
  return entries.filter((entry): entry is MenuItem => entry.kind === 'item');
}

/** 菜单的左上角：放在 anchor（相对树卡），超出树卡就往回挪。 */
function fitIntoTree(
  anchor: { readonly x: number; readonly y: number },
  menu: HTMLElement,
): { left: number; top: number } {
  const container = menu.offsetParent;
  const bounds = container?.getBoundingClientRect() ?? new DOMRect();
  const maxLeft = bounds.width - menu.offsetWidth - EDGE_MARGIN;
  const maxTop = bounds.height - menu.offsetHeight - EDGE_MARGIN;
  return {
    left: Math.max(EDGE_MARGIN, Math.min(anchor.x - bounds.left, maxLeft)),
    top: Math.max(EDGE_MARGIN, Math.min(anchor.y - bounds.top, maxTop)),
  };
}

/** 在菜单外面按下指针时关掉它。 */
function useCloseOnOutsidePointer(ref: RefObject<HTMLElement | null>, onClose: () => void): void {
  useEffect(() => {
    const handlePointerDown = (event: PointerEvent): void => {
      const isInside = event.target instanceof Node && ref.current?.contains(event.target) === true;
      if (!isInside) {
        onClose();
      }
    };
    document.addEventListener('pointerdown', handlePointerDown, true);
    return () => document.removeEventListener('pointerdown', handlePointerDown, true);
  }, [ref, onClose]);
}

/** 摆到 anchor 上、拿到键盘焦点；返回要用的位置。 */
function usePlacement(
  ref: RefObject<HTMLElement | null>,
  anchor: { readonly x: number; readonly y: number },
): { left: number; top: number } {
  const [position, setPosition] = useState({ left: 0, top: 0 });
  useLayoutEffect(() => {
    const element = ref.current;
    if (element === null) {
      return;
    }
    setPosition(fitIntoTree(anchor, element));
    element.focus({ preventScroll: true });
  }, [ref, anchor]);
  return position;
}

/** 菜单开着时按的键：↑↓ 换高亮的那一项、↩ 选它、字母直接选、Esc 关；吞掉所有键。 */
function menuKeyHandler(
  items: readonly MenuItem[],
  hot: {
    readonly id: TreeMenuItemId | undefined;
    readonly set: (id: TreeMenuItemId | undefined) => void;
  },
  callbacks: { readonly onChoose: (item: MenuItem) => void; readonly onClose: () => void },
): (event: KeyboardEvent<HTMLDivElement>) => void {
  return (event) => {
    event.preventDefault();
    event.stopPropagation();
    const action = keyActionOf(MENU_KEYS, event);
    if (action === 'close') {
      callbacks.onClose();
      return;
    }
    const hotIndex = items.findIndex((item) => item.id === hot.id);
    if (action === 'previous' || action === 'next') {
      const step = action === 'next' ? 1 : -1;
      hot.set(items[(hotIndex + step + items.length) % items.length]?.id);
      return;
    }
    const letter = menuLetterOf(event);
    const chosen =
      action === 'choose' ? items[hotIndex] : items.find((item) => item.letter === letter);
    if (chosen !== undefined) {
      callbacks.onChoose(chosen);
    }
  };
}

function MenuItemButton(props: {
  readonly item: MenuItem;
  readonly isHot: boolean;
  readonly onHover: (id: TreeMenuItemId) => void;
  readonly onChoose: (item: MenuItem) => void;
}): ReactNode {
  const { item } = props;
  const text = useText(treeMessages);
  const label = text[LABEL_KEYS[item.id]];
  return (
    <button
      type={PLAIN_BUTTON}
      role={ITEM_ROLE}
      className={styles.menuItem}
      data-hot={props.isHot}
      data-danger={item.isDanger === true}
      tabIndex={-1}
      onPointerEnter={() => props.onHover(item.id)}
      onClick={() => props.onChoose(item)}
    >
      <span>{item.count === undefined ? label : formatMessage(label, { count: item.count })}</span>
      {item.shortcut === undefined ? null : (
        <span className={styles.menuShortcut}>{item.shortcut}</span>
      )}
      <span className={styles.menuLetter}>{item.letter}</span>
    </button>
  );
}

/**
 * 树卡里的右键菜单。开着时它拿着键盘焦点：↑↓ 选，↩ 确定，按字母直接选，Esc 关；别的键都吞掉，不往外传。
 * 在菜单外面按下鼠标也关。
 */
export function TreeMenu(props: {
  readonly label: string;
  readonly entries: readonly TreeMenuEntry[];
  readonly anchor: { readonly x: number; readonly y: number };
  readonly onChoose: (item: MenuItem) => void;
  readonly onClose: () => void;
}): ReactNode {
  const { entries, onChoose, onClose } = props;
  const ref = useRef<HTMLDivElement>(null);
  const items = itemsOf(entries);
  const [hotId, setHotId] = useState(items[0]?.id);
  const position = usePlacement(ref, props.anchor);
  useCloseOnOutsidePointer(ref, onClose);
  return (
    <div
      ref={ref}
      role={MENU_ROLE}
      aria-label={props.label}
      tabIndex={-1}
      className={styles.menu}
      style={position}
      {...shortcutPopupProps}
      onKeyDown={menuKeyHandler(items, { id: hotId, set: setHotId }, { onChoose, onClose })}
      onContextMenu={(event) => event.preventDefault()}
    >
      {entries.map((entry, index) =>
        entry.kind === 'separator' ? (
          <div key={index} className={styles.menuSeparator} />
        ) : (
          <MenuItemButton
            key={entry.id}
            item={entry}
            isHot={entry.id === hotId}
            onHover={setHotId}
            onChoose={onChoose}
          />
        ),
      )}
    </div>
  );
}
