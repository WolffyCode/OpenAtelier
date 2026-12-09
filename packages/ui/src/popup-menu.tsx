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
import { Icon } from './icons.tsx';
import styles from './popup-menu.module.css';
import { shortcutPopupProps } from './shortcuts.tsx';

// 弹出菜单：右键菜单、⇧F10 打开的菜单。开着时它拿着键盘焦点，是快捷键的弹层（外层的键不往下走，需求 0045）；
// 子菜单是摆在旁边的又一块面板，焦点在最里面那一块上。每块面板画在浏览器的顶层（popover），不被卡片裁掉，
// 节点还留在原处：焦点在菜单里时往外找得到它所在的卡（需求 0084）

/** 菜单里的一项：能点的，或者一条分隔线。 */
export type PopupMenuEntry =
  | { readonly kind: 'separator' }
  | {
      readonly kind: 'item';
      readonly id: string;
      readonly label: string;
      /** 图标名：有一项带图标，整个菜单都留出图标那一列（需求 0075）。 */
      readonly icon?: string | undefined;
      /** 右边写的快捷键，已经是显示用的字（`⌘V`）。 */
      readonly shortcutLabel?: string | undefined;
      /** 右边写的一句说明：为什么灰着（「还没拷贝」）、有多少（「3 张卡」）。 */
      readonly hint?: string | undefined;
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
  /** 量好大小以后左上角放在哪；给了就不按 `anchor` 摆（根菜单才有）。 */
  readonly place?: PlaceMenu | undefined;
}

/** 量好菜单（或别的弹出的东西）多大以后，它的左上角放在哪。 */
export type PlaceMenu = (size: { readonly width: number; readonly height: number }) => {
  readonly left: number;
  readonly top: number;
};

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
const ICON_SIZE = 13;
const MENU_TARGET_ATTRIBUTE = 'data-menu-target';
// 开关由菜单自己管：不要浏览器的点外面就关、Esc 就关
const MANUAL_POPOVER = 'manual';
const POPOVER_OPEN = ':popover-open';

function isSelectable(entry: PopupMenuEntry): entry is Item {
  return entry.kind === 'item' && entry.isDisabled !== true;
}

/** 面板在窗口里的左上角：放在 anchor 上，超出窗口就往回挪；挨着别的面板、右边放不下时放到它左边。 */
function placeOf(panel: Panel, menu: HTMLElement): { left: number; top: number } {
  if (panel.place !== undefined) {
    return { ...panel.place({ width: menu.offsetWidth, height: menu.offsetHeight }) };
  }
  const maxLeft = window.innerWidth - menu.offsetWidth - EDGE_MARGIN;
  const maxTop = window.innerHeight - menu.offsetHeight - EDGE_MARGIN;
  const isFlipped = panel.beside !== undefined && panel.anchor.x > maxLeft;
  const left = isFlipped
    ? (panel.beside?.left ?? 0) - menu.offsetWidth + SUBMENU_OVERLAP
    : Math.min(panel.anchor.x, maxLeft);
  return {
    left: Math.max(EDGE_MARGIN, left),
    top: Math.max(EDGE_MARGIN, Math.min(panel.anchor.y, maxTop)),
  };
}

function itemElementIn(menu: HTMLElement, item: Item | undefined): HTMLElement | null {
  return item === undefined
    ? null
    : menu.querySelector<HTMLElement>(`[data-item-id="${CSS.escape(item.id)}"]`);
}

/** 菜单开着时按的字母：一个不带 ⌘、Ctrl、Alt 的可见字符，大小写不论。 */
function letterOf(press: KeyPress): string | undefined {
  const isSingleCharacter = press.key.length === 1 && press.key.trim() !== '';
  return !hasCommandModifier(press) && isSingleCharacter ? press.key.toUpperCase() : undefined;
}

/** 整个菜单要不要留出打勾那一列、图标那一列：有一项要，每一项都留，字才对得齐。 */
interface MenuColumns {
  readonly hasChecks: boolean;
  readonly hasIcons: boolean;
}

function columnsOf(entries: readonly PopupMenuEntry[]): MenuColumns {
  const items = entries.filter((entry) => entry.kind === 'item');
  return {
    hasChecks: items.some((item) => item.isChecked !== undefined),
    hasIcons: items.some((item) => item.icon !== undefined),
  };
}

/** 一项左边留的列：打勾、图标；整个菜单有一项要，每一项都留，字才对得齐。 */
function ItemColumns(props: { readonly item: Item; readonly columns: MenuColumns }): ReactNode {
  const { item, columns } = props;
  return (
    <>
      {columns.hasChecks ? (
        <span className={styles.check} aria-hidden>
          {item.isChecked === true ? CHECK_MARK : null}
        </span>
      ) : null}
      {columns.hasIcons ? (
        <span className={styles.icon} aria-hidden data-icon-slot>
          {item.icon === undefined ? null : <Icon name={item.icon} size={ICON_SIZE} />}
        </span>
      ) : null}
    </>
  );
}

/** 一项右边写的东西：说明、快捷键、字母、子菜单的箭头。 */
function ItemTrailer(props: { readonly item: Item }): ReactNode {
  const { item } = props;
  return (
    <>
      {item.hint === undefined ? null : <span className={styles.hint}>{item.hint}</span>}
      {item.shortcutLabel === undefined ? null : (
        <span className={styles.shortcut}>{item.shortcutLabel}</span>
      )}
      {item.letter === undefined ? null : <span className={styles.letter}>{item.letter}</span>}
      {item.submenu === undefined ? null : (
        <span className={styles.arrow} aria-hidden>
          {SUBMENU_ARROW}
        </span>
      )}
    </>
  );
}

const CLIPPABLE_TEXT = `.${styles.label}, .${styles.hint}`;

/** 被省略了的名字、说明：鼠标停上去时用系统提示给出全文；放得下的不出提示，不然每一项停一下都冒提示。 */
function titleClippedText(item: HTMLElement): void {
  for (const text of item.querySelectorAll<HTMLElement>(CLIPPABLE_TEXT)) {
    if (text.scrollWidth > text.clientWidth) {
      text.setAttribute('title', text.textContent ?? '');
    } else {
      text.removeAttribute('title');
    }
  }
}

function ItemButton(props: {
  readonly item: Item;
  readonly isHot: boolean;
  readonly columns: MenuColumns;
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
      onPointerEnter={(event) => {
        titleClippedText(event.currentTarget);
        props.onHover(item, event.currentTarget);
      }}
      onClick={(event) => props.onPick(item, event.currentTarget)}
    >
      <ItemColumns item={item} columns={props.columns} />
      <span className={styles.label}>{item.label}</span>
      <ItemTrailer item={item} />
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
      const element = itemElementIn(menu, item);
      if (item !== undefined && element !== null) {
        hot.set(item.id);
        actions.onPick(item, element);
      }
    };
    const hotIndex = items.findIndex((item) => item.id === hot.id);
    const hotItem = items[hotIndex];
    // 菜单比窗口高、里面滚着时，键盘走到的项要露出来
    const step = (delta: number): void => {
      const next = items[(hotIndex + delta + items.length) % items.length];
      hot.set(next?.id);
      itemElementIn(menu, next)?.scrollIntoView({ block: 'nearest' });
    };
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
  // 先放进顶层再量：没打开的 popover 不占地方，量出来是 0
  useLayoutEffect(() => {
    const menu = ref.current;
    if (menu === null) {
      return;
    }
    if (!menu.matches(POPOVER_OPEN)) {
      menu.showPopover();
    }
    setPosition(placeOf(panel, menu));
  }, [panel]);
  // 焦点在最里面那一块上：子菜单关掉时回到这一块
  useLayoutEffect(() => {
    if (state.isTopmost) {
      ref.current?.focus({ preventScroll: true });
    }
  }, [state.isTopmost]);
  const columns = columnsOf(panel.entries);
  return (
    <div
      ref={ref}
      role={MENU_ROLE}
      aria-label={panel.label}
      tabIndex={-1}
      popover={MANUAL_POPOVER}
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
            columns={columns}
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

/** 菜单对着的那个东西开着时描一圈线（主题里的 `[data-menu-target]`），收起来就撤掉。 */
function useMarkTarget(target: HTMLElement | undefined): void {
  useEffect(() => {
    if (target === undefined) {
      return undefined;
    }
    target.setAttribute(MENU_TARGET_ATTRIBUTE, String(true));
    return () => target.removeAttribute(MENU_TARGET_ATTRIBUTE);
  }, [target]);
}

/**
 * 收起来时焦点还在菜单里（或者跟着菜单一起没了），就还给打开前有焦点的地方；选的那一项自己把焦点挪走了（比如打开改名的框）就不抢。
 * 打开前的焦点在第一次画的时候记：面板一挂上就把焦点拿走了。
 */
function useReturnFocus(layerRef: RefObject<HTMLElement | null>): void {
  const [focusedBefore] = useState(() => document.activeElement);
  useLayoutEffect(() => {
    const layer = layerRef.current;
    return () => {
      const focused = document.activeElement;
      const isFocusInMenu =
        focused === null || focused === document.body || layer?.contains(focused) === true;
      if (isFocusInMenu && focusedBefore instanceof HTMLElement && focusedBefore.isConnected) {
        focusedBefore.focus({ preventScroll: true });
      }
    };
  }, [layerRef, focusedBefore]);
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

/** 菜单第一次画出来、根菜单摆好以后调一次 `onOpened`（子菜单的布局效果先跑，到这里根菜单已经量好、摆好）。 */
function useOnOpened(
  layerRef: RefObject<HTMLDivElement | null>,
  onOpened: ((menu: HTMLElement) => void) | undefined,
): void {
  const onOpenedRef = useRef(onOpened);
  useLayoutEffect(() => {
    const menu = layerRef.current?.querySelector<HTMLElement>(`[role="${MENU_ROLE}"]`);
    if (menu !== null && menu !== undefined) {
      onOpenedRef.current?.(menu);
    }
  }, [layerRef]);
}

/**
 * 弹出菜单，摆在 `anchor`（窗口里的位置）上、不超出窗口；比窗口还高时里面能滚。开着时拿着键盘焦点：↑↓ 选，→ 进子菜单、← 回上一级，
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
  /** 菜单对着的那个东西（右键点的那一行、那个页签）：开着时描一圈线，选中不变（需求 0075）。 */
  readonly target?: HTMLElement | undefined;
  /** 量好大小以后左上角放在哪（比如从外壳的浮岛往画布里面弹）；不给就放在 `anchor` 上、不超出窗口。 */
  readonly place?: PlaceMenu | undefined;
  /** 菜单第一次摆好时调一次，交出菜单那块元素（比如播一段弹出的动画）。 */
  readonly onOpened?: ((menu: HTMLElement) => void) | undefined;
  readonly onChoose: (id: string) => void;
  readonly onClose: () => void;
}): ReactNode {
  const { onChoose, onClose } = props;
  const layerRef = useRef<HTMLDivElement>(null);
  const [submenus, setSubmenus] = useState<readonly OpenSubmenu[]>([]);
  useCloseOnOutsidePointer(layerRef, props.opener, onClose);
  useMarkTarget(props.target);
  useReturnFocus(layerRef);
  useOnOpened(layerRef, props.onOpened);
  const root: Panel = {
    label: props.label,
    entries: props.entries,
    anchor: props.anchor,
    place: props.place,
  };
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
