import { cardsByRecentUse, type CanvasState, type CardState } from '@openatelier/client-core';
import {
  type WindowEdge,
  Icon,
  type PlaceMenu,
  placeFromBar,
  type PopoverPresence,
  shortcutPopupProps,
  useDisplayText,
  usePlacedPopover,
  usePopoverPresence,
  useShrinkIntoEdge,
  useText,
} from '@openatelier/ui';
import { useId, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { useCardActions } from '../card/card-actions.ts';
import { readTabDisplay, currentTabState } from '../component-host/tab-display.ts';
import { messages } from '../messages.ts';
import { useCanvasUi } from './canvas-ui-store.ts';
import { FLOATING_BAR_SELECTOR } from '../overlay/overlay-store.ts';
import { useCanvasEnvironment } from './canvas-environment.ts';
import styles from './card-finder.module.css';
import { revealCard } from './reveal-card.ts';
import { useCanvasRuntime } from './canvas-runtime.ts';
import { useAvoid } from '../overlay/avoid-area.ts';

// 第一行是此刻选中的那张，默认选第二行：⌘E ↩ 就是回到上一张（设计第 3.3 节）
const PREVIOUS_CARD_ROW = 1;
const ROW_ICON_SIZE = 14;
const LISTBOX_ROLE = 'listbox';
const OPTION_ROLE = 'option';
const DIALOG_ROLE = 'dialog';
/** 浮岛上找卡片的按钮：找卡片的面板从它那里长出来。 */
const FIND_CARDS_BUTTON_SELECTOR = '[data-find-cards]';

/**
 * 找卡片的面板从浮岛上的放大镜那里弹出：弹出时才去找按钮和它所在的那一条，找不到就放在窗口左上角。⌘E 打开的也从这里出来。
 */
function placeFromFindCardsButton(edge: WindowEdge): PlaceMenu {
  return (popup) => {
    const button = document.querySelector(FIND_CARDS_BUTTON_SELECTOR);
    const bar = button?.closest(FLOATING_BAR_SELECTOR) ?? null;
    return placeFromBar(bar, button, edge)(popup);
  };
}

/** 清单里的一行：哪张卡，写什么（当前页签的名字和图标、卡片类型）。 */
interface FinderRow {
  readonly card: CardState;
  readonly title: string;
  readonly icon: string;
  readonly typeName: string;
}

/** 这张画布上的卡，最近用过的在前，每张写当前页签的名字和卡片类型。 */
function useFinderRows(state: CanvasState): FinderRow[] {
  const runtime = useCanvasRuntime();
  const display = useDisplayText();
  const recent = useCanvasUi((ui) => ui.recentCardIds);
  return useMemo(
    () =>
      cardsByRecentUse(state.cards, recent).flatMap((card) => {
        const tab = card.tabs.find((each) => each.id === card.activeTabId);
        if (tab === undefined) {
          return [];
        }
        const shown = readTabDisplay(runtime, tab, currentTabState(runtime, tab));
        const cardType =
          tab.kind === 'blank' ? undefined : runtime.cardTypes.findByComponent(tab.component);
        const typeName = cardType === undefined ? '' : display(cardType.title);
        return [{ card, title: display(shown.title), icon: shown.icon, typeName }];
      }),
    [state.cards, recent, runtime, display],
  );
}

/** 打的字在页签名或卡片类型里（不分大小写）。 */
function matchesQuery(row: FinderRow, query: string): boolean {
  const needle = query.trim().toLocaleLowerCase();
  return (
    needle === '' ||
    row.title.toLocaleLowerCase().includes(needle) ||
    row.typeName.toLocaleLowerCase().includes(needle)
  );
}

/** 清单第几行的元素 id：输入框的 aria-activedescendant 指着它。 */
function optionIdOf(listId: string, index: number): string {
  return `${listId}-${String(index)}`;
}

// ↑↓ 在清单里挪几行
const ARROW_STEPS: Readonly<Record<string, number>> = { ArrowDown: 1, ArrowUp: -1 };

/** 输入框上的键：↑↓ 挑（到头绕回来），↩ 飞过去，Esc 收起。 */
function useFinderKeys(finder: {
  readonly matched: readonly FinderRow[];
  readonly hotIndex: number;
  readonly setHot: (index: number) => void;
  readonly go: (row: FinderRow | undefined) => void;
  readonly close: () => void;
}): (event: KeyboardEvent<HTMLInputElement>) => void {
  const { matched, hotIndex, setHot, go, close } = finder;
  return (event) => {
    const step = ARROW_STEPS[event.key];
    if (step !== undefined && matched.length > 0) {
      event.preventDefault();
      setHot((hotIndex + step + matched.length) % matched.length);
      return;
    }
    if (event.key === 'Enter') {
      event.preventDefault();
      go(matched[hotIndex]);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      close();
    }
  };
}

/** 清单：每行是当前页签的图标和名字、卡片类型；按下就飞过去。 */
function FinderOptions(props: {
  readonly listId: string;
  readonly matched: readonly FinderRow[];
  readonly hotIndex: number;
  readonly go: (row: FinderRow) => void;
}): ReactNode {
  const text = useText(messages);
  const { listId, matched, hotIndex, go } = props;
  return (
    <div id={listId} className={styles.list} role={LISTBOX_ROLE} aria-label={text.cardFinder}>
      {matched.length === 0 ? <div className={styles.empty}>{text.cardFinderEmpty}</div> : null}
      {matched.map((row, index) => (
        <div
          key={row.card.id}
          id={optionIdOf(listId, index)}
          className={styles.row}
          role={OPTION_ROLE}
          aria-selected={index === hotIndex}
          data-card-finder-row={row.card.id}
          // 按下就走，不等 click：不然输入框先失焦、面板先收起
          onPointerDown={(event) => {
            event.preventDefault();
            go(row);
          }}
        >
          <Icon name={row.icon} size={ROW_ICON_SIZE} />
          <span className={styles.title}>{row.title}</span>
          <span className={styles.type}>{row.typeName}</span>
        </div>
      ))}
    </div>
  );
}

/**
 * 找卡片（⌘E 或浮岛上的放大镜，需求 0191，设计第 3.3 节）：从浮岛的放大镜那里长出来；这张画布所有卡的清单，
 * 最近用过的在前，默认选中第二行；打字按页签名、卡片类型筛；↑↓ 挑，↩ 飞过去并选中它，Esc 收起。
 */
function CardFinderPanel(props: {
  readonly state: CanvasState;
  readonly presence: PopoverPresence;
}): ReactNode {
  const text = useText(messages);
  const environment = useCanvasEnvironment();
  const actions = useCardActions();
  const close = useCanvasUi((ui) => ui.closeCardFinder);
  const rows = useFinderRows(props.state);
  const [query, setQuery] = useState('');
  const [hot, setHot] = useState(PREVIOUS_CARD_ROW);
  const listId = useId();
  const matched = rows.filter((row) => matchesQuery(row, query));
  const hotIndex = Math.min(hot, matched.length - 1);
  const go = (row: FinderRow | undefined): void => {
    close();
    if (row !== undefined) {
      actions.select(row.card.id);
      revealCard(environment, row.card);
    }
  };
  const onKeyDown = useFinderKeys({ matched, hotIndex, setHot, go, close });
  const panelRef = useRef<HTMLDivElement>(null);
  const edge = useAvoid((area) => area.edge);
  const position = usePlacedPopover(panelRef, {
    edge,
    place: placeFromFindCardsButton(edge),
  });
  const { isClosing, onExited } = props.presence;
  useShrinkIntoEdge(panelRef, { edge, isClosing, onExited });
  return (
    <div
      ref={panelRef}
      className={styles.finder}
      style={position}
      inert={isClosing}
      role={DIALOG_ROLE}
      aria-label={text.cardFinder}
      {...shortcutPopupProps}
    >
      <input
        className={styles.query}
        aria-label={text.cardFinder}
        aria-controls={listId}
        aria-activedescendant={matched.length === 0 ? undefined : optionIdOf(listId, hotIndex)}
        placeholder={text.cardFinderPlaceholder}
        value={query}
        // 开着就是为了打字找：一打开光标就在这
        autoFocus
        onChange={(event) => {
          setQuery(event.target.value);
          setHot(0);
        }}
        onKeyDown={onKeyDown}
        onBlur={close}
      />
      <FinderOptions listId={listId} matched={matched} hotIndex={hotIndex} go={go} />
    </div>
  );
}

/** 找卡片的面板：开着才画（⌘E 开，见 canvas-shortcuts.tsx；或者点浮岛上的放大镜），收起时先缩回放大镜那里再拿掉。 */
export function CardFinder(props: { readonly state: CanvasState }): ReactNode {
  const isOpen = useCanvasUi((ui) => ui.isCardFinderOpen);
  const presence = usePopoverPresence(isOpen);
  if (!presence.isMounted) {
    return null;
  }
  return <CardFinderPanel key={presence.generation} state={props.state} presence={presence} />;
}
