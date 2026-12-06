import { hasCommandModifier, type KeyPress } from '@openatelier/sdk';
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
} from 'react';
import styles from './popup-menu.module.css';
import { shortcutPopupProps } from './shortcuts.tsx';

// 弹出菜单：右键菜单、⇧F10 打开的菜单。开着时它拿着键盘焦点，是快捷键的弹层（外层的键不往下走，需求 0045）；
// 子菜单是摆在旁边的又一块面板，焦点在最里面那一块上

/** 菜单里的一项：能点的，或者一条分隔线。 */
export type PopupMenuEntry =
  | { readonly kind: 'separator' }
  | {
      readonly kind: 'item';
      readonly id: string;
      readonly label: string;
      /** 右边写的快捷键，已经是显示用的字（`⌘V`）。 */
      readonly shortcutLabel?: string | undefined;
      /** 菜单开着时按这个字母直接选它。 */
      readonly letter?: string | undefined;
      readonly isDisabled?: boolean | undefined;
      /** 能打勾的项：给了就是勾没勾。 */
      readonly isChecked?: boolean | undefined;
      readonly isDanger?: boolean | undefined;
      /** 给了就是子菜单：选它是打开子菜单。 */
      readonly submenu?: readonly PopupMenuEntry[] | undefined;
    };

type Item = Extract<PopupMenuEntry, { readonly kind: 'item' }>;

interface Point {
  readonly x: number;
  readonly y: number;
}

/** 一块面板：根菜单，或者某一项打开的子菜单。`beside` 是它挨着的那块面板，右边放不下时放到它左边。 */
interface Panel {
  readonly label: string;
  readonly entries: readonly PopupMenuEntry[];
  readonly anchor: Point;
  readonly beside?: DOMRect | undefined;
}

const MENU_ROLE = 'menu';
const ITEM_ROLE = 'menuitem';
const CHECK_ITEM_ROLE = 'menuitemcheckbox';
const SEPARATOR_ROLE = 'separator';
const PLAIN_BUTTON = 'button';
const SUBMENU_POPUP = 'menu';
const CHECK_MARK = '✓';
const SUBMENU_ARROW = '›';
const EDGE_MARGIN = 6;
// 子菜单压着上一块面板的边一点，鼠标横着挪过去不会掉出去
const SUBMENU_OVERLAP = 4;

function isSelectable(entry: PopupMenuEntry): entry is Item {
  return entry.kind === 'item' && entry.isDisabled !== true;
}

/** 面板的左上角（相对定位它的那个框）：放在 anchor 上，超出框就往回挪；挨着别的面板、右边放不下时放到它左边。 */
function placeOf(panel: Panel, menu: HTMLElement): { left: number; top: number } {
  const bounds = menu.offsetParent?.getBoundingClientRect() ?? new DOMRect();
  const maxLeft = bounds.width - menu.offsetWidth - EDGE_MARGIN;
  const maxTop = bounds.height - menu.offsetHeight - EDGE_MARGIN;
  const wantedLeft = panel.anchor.x - bounds.left;
  const isFlipped = panel.beside !== undefined && wantedLeft > maxLeft;
  const left = isFlipped
    ? (panel.beside?.left ?? 0) - bounds.left - menu.offsetWidth + SUBMENU_OVERLAP
    : Math.min(wantedLeft, maxLeft);
  return {
    left: Math.max(EDGE_MARGIN, left),
    top: Math.max(EDGE_MARGIN, Math.min(panel.anchor.y - bounds.top, maxTop)),
  };
}

/** 菜单开着时按的字母：一个不带 ⌘、Ctrl、Alt 的可见字符，大小写不论。 */
function letterOf(press: KeyPress): string | undefined {
  const isSingleCharacter = press.key.length === 1 && press.key.trim() !== '';
  return !hasCommandModifier(press) && isSingleCharacter ? press.key.toUpperCase() : undefined;
}

function ItemButton(props: {
  readonly item: Item;
  readonly isHot: boolean;
  readonly hasChecks: boolean;
  readonly isOpen: boolean;
  readonly onHover: (item: Item, element: HTMLElement) => void;
  readonly onPick: (item: Item, element: HTMLElement) => void;
}): ReactNode {
  const { item } = props;
  const hasSubmenu = item.submenu !== undefined;
  return (
    <button
      type={PLAIN_BUTTON}
      role={item.isChecked === undefined ? ITEM_ROLE : CHECK_ITEM_ROLE}
      aria-checked={item.isChecked}
      aria-disabled={item.isDisabled === true}
      aria-haspopup={hasSubmenu ? SUBMENU_POPUP : undefined}
      aria-expanded={hasSubmenu ? props.isOpen : undefined}
      className={styles.item}
      data-item-id={item.id}
      data-hot={props.isHot}
      data-danger={item.isDanger === true}
      tabIndex={-1}
      onPointerEnter={(event) => props.onHover(item, event.currentTarget)}
      onClick={(event) => props.onPick(item, event.currentTarget)}
    >
      {props.hasChecks ? (
        <span className={styles.check} aria-hidden>
          {item.isChecked === true ? CHECK_MARK : null}
        </span>
      ) : null}
      <span>{item.label}</span>
      {item.shortcutLabel === undefined ? null : (
        <span className={styles.shortcut}>{item.shortcutLabel}</span>
      )}
      {item.letter === undefined ? null : <span className={styles.letter}>{item.letter}</span>}
      {hasSubmenu ? (
        <span className={styles.arrow} aria-hidden>
          {SUBMENU_ARROW}
        </span>
      ) : null}
    </button>
  );
}

/** 面板要告诉菜单的事：选了一项（或者要打开它的子菜单）、鼠标移到一项上、要关掉这一层。 */
interface PanelActions {
  readonly onPick: (item: Item, element: HTMLElement) => void;
  readonly onHover: (item: Item, element: HTMLElement) => void;
  readonly onBack: () => void;
}

type KeyAction = 'previous' | 'next' | 'back' | 'pick' | 'enterSubmenu' | 'leaveSubmenu';

const KEY_ACTIONS: Readonly<Record<string, KeyAction>> = {
  ArrowUp: 'previous',
  ArrowDown: 'next',
  Escape: 'back',
  Enter: 'pick',
  ArrowRight: 'enterSubmenu',
  ArrowLeft: 'leaveSubmenu',
};

/** 这一层面板的按键：↑↓ 换亮着的项，↩ → 选它或者打开它的子菜单，← Esc 关这一层，字母直接选；键都不往外传。 */
function panelKeyHandler(
  items: readonly Item[],
  hot: { readonly id: string | undefined; readonly set: (id: string | undefined) => void },
  actions: PanelActions & { readonly canGoLeft: boolean },
): (event: KeyboardEvent<HTMLElement>) => void {
  return (event) => {
    event.preventDefault();
    event.stopPropagation();
    const menu = event.currentTarget;
    const pick = (item: Item | undefined): void => {
      const element = menu.querySelector<HTMLElement>(
        `[data-item-id="${CSS.escape(item?.id ?? '')}"]`,
      );
      if (item !== undefined && element !== null) {
        hot.set(item.id);
        actions.onPick(item, element);
      }
    };
    const hotIndex = items.findIndex((item) => item.id === hot.id);
    const hotItem = items[hotIndex];
    const step = (delta: number): void =>
      hot.set(items[(hotIndex + delta + items.length) % items.length]?.id);
    const runs: Readonly<Record<KeyAction, () => void>> = {
      previous: () => step(-1),
      next: () => step(1),
      back: actions.onBack,
      pick: () => pick(hotItem),
      enterSubmenu: () => pick(hotItem?.submenu === undefined ? undefined : hotItem),
      leaveSubmenu: () => (actions.canGoLeft ? actions.onBack() : undefined),
    };
    const action = KEY_ACTIONS[event.key];
    if (action !== undefined) {
      runs[action]();
      return;
    }
    const letter = letterOf(event);
    if (letter !== undefined) {
      pick(items.find((item) => item.letter?.toUpperCase() === letter));
    }
  };
}

function MenuPanel(props: {
  readonly panel: Panel;
  readonly state: { readonly isTopmost: boolean; readonly openItemId: string | undefined };
  readonly actions: PanelActions & { readonly canGoLeft: boolean };
}): ReactNode {
  const { panel, state, actions } = props;
  const ref = useRef<HTMLDivElement>(null);
  const items = panel.entries.filter(isSelectable);
  const [hotId, setHotId] = useState(items[0]?.id);
  const [position, setPosition] = useState({ left: 0, top: 0 });
  useLayoutEffect(() => {
    if (ref.current !== null) {
      setPosition(placeOf(panel, ref.current));
    }
  }, [panel]);
  // 焦点在最里面那一块上：子菜单关掉时回到这一块
  useLayoutEffect(() => {
    if (state.isTopmost) {
      ref.current?.focus({ preventScroll: true });
    }
  }, [state.isTopmost]);
  const hasChecks = panel.entries.some(
    (entry) => entry.kind === 'item' && entry.isChecked !== undefined,
  );
  return (
    <div
      ref={ref}
      role={MENU_ROLE}
      aria-label={panel.label}
      tabIndex={-1}
      className={styles.menu}
      style={position}
      onKeyDown={panelKeyHandler(items, { id: hotId, set: setHotId }, actions)}
      onContextMenu={(event) => event.preventDefault()}
    >
      {panel.entries.map((entry, index) =>
        entry.kind === 'separator' ? (
          <div key={index} role={SEPARATOR_ROLE} className={styles.separator} />
        ) : (
          <ItemButton
            key={entry.id}
            item={entry}
            isHot={entry.id === hotId}
            hasChecks={hasChecks}
            isOpen={entry.id === state.openItemId}
            onHover={(item, element) => {
              setHotId(item.isDisabled === true ? hotId : item.id);
              actions.onHover(item, element);
            }}
            onPick={actions.onPick}
          />
        ),
      )}
    </div>
  );
}

/** 在菜单外面按下指针时关掉它；按在打开它的按钮上不算，由按钮自己关，不然刚关掉又被这一下点开。 */
function useCloseOnOutsidePointer(
  ref: RefObject<HTMLElement | null>,
  opener: HTMLElement | undefined,
  onClose: () => void,
): void {
  useEffect(() => {
    const handlePointerDown = (event: PointerEvent): void => {
      const target = event.target instanceof Node ? event.target : null;
      const isInside = [ref.current, opener].some((element) => element?.contains(target) === true);
      if (!isInside) {
        onClose();
      }
    };
    document.addEventListener('pointerdown', handlePointerDown, true);
    return () => document.removeEventListener('pointerdown', handlePointerDown, true);
  }, [ref, opener, onClose]);
}

/** 一项打开的子菜单：是哪一项，面板摆在哪。 */
interface OpenSubmenu {
  readonly item: Item;
  readonly panel: Panel;
}

function submenuOf(item: Item, element: HTMLElement): OpenSubmenu | undefined {
  if (item.submenu === undefined || item.isDisabled === true) {
    return undefined;
  }
  const itemBox = element.getBoundingClientRect();
  const beside = element.closest(`[role="${MENU_ROLE}"]`)?.getBoundingClientRect() ?? itemBox;
  const anchor = { x: beside.right - SUBMENU_OVERLAP, y: itemBox.top - EDGE_MARGIN };
  return { item, panel: { label: item.label, entries: item.submenu, anchor, beside } };
}

/**
 * 弹出菜单，摆在 `anchor`（屏幕上的位置）上、不超出定位它的那个框。开着时拿着键盘焦点：↑↓ 选，→ 进子菜单、← 回上一级，
 * ↩ 确定，按一项的字母直接选，Esc 关一层；别的键都吞掉。在菜单外面按下鼠标也关。选了一项调 `onChoose`，
 * 关不关由调用方定（一般是关）。
 */
export function PopupMenu(props: {
  /** 无障碍名。 */
  readonly label: string;
  readonly entries: readonly PopupMenuEntry[];
  readonly anchor: Point;
  /** 点一下开、再点一下关的按钮；右键菜单没有。 */
  readonly opener?: HTMLElement | undefined;
  readonly onChoose: (id: string) => void;
  readonly onClose: () => void;
}): ReactNode {
  const { onChoose, onClose } = props;
  const layerRef = useRef<HTMLDivElement>(null);
  const [submenus, setSubmenus] = useState<readonly OpenSubmenu[]>([]);
  useCloseOnOutsidePointer(layerRef, props.opener, onClose);
  const root: Panel = { label: props.label, entries: props.entries, anchor: props.anchor };
  const panels = [root, ...submenus.map((each) => each.panel)];
  const actionsAt = (depth: number): PanelActions & { readonly canGoLeft: boolean } => {
    const openAt = (item: Item, element: HTMLElement): boolean => {
      const submenu = submenuOf(item, element);
      setSubmenus((open) => [...open.slice(0, depth), ...(submenu === undefined ? [] : [submenu])]);
      return submenu !== undefined;
    };
    return {
      canGoLeft: depth > 0,
      onHover: openAt,
      onPick: (item, element) => {
        if (!openAt(item, element) && item.isDisabled !== true) {
          onChoose(item.id);
        }
      },
      onBack: depth === 0 ? onClose : () => setSubmenus((open) => open.slice(0, depth - 1)),
    };
  };
  return (
    <div ref={layerRef} className={styles.layer} {...shortcutPopupProps}>
      {panels.map((panel, depth) => (
        <MenuPanel
          key={depth}
          panel={panel}
          state={{ isTopmost: depth === panels.length - 1, openItemId: submenus[depth]?.item.id }}
          actions={actionsAt(depth)}
        />
      ))}
    </div>
  );
}
