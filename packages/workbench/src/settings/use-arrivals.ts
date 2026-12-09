import type { SettingsOpenEvent, SettingsPageState } from '@openatelier/client-core';
import type { CardId, SettingsCardWidth } from '@openatelier/sdk';
import { useText } from '@openatelier/ui';
import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { messages } from '../messages.ts';
import { useUi } from '../ui-store.ts';
import { useWorkbench } from '../workbench-context.ts';
import { COLUMN_SELECTOR, focusInto } from './card-navigation.ts';
import { layoutColumns, scrollLeftToShow } from './settings-geometry.ts';

const SMOOTH: ScrollBehavior = 'smooth';
const INSTANT: ScrollBehavior = 'instant';
const WARN = 'warn';

/** 现在开着的各列是哪档宽度。 */
export function widthsOf(state: SettingsPageState): readonly SettingsCardWidth[] {
  return state.columns.map((column) => column.width);
}

/** 让第 `index` 列整个露出来。 */
function revealColumn(
  deck: HTMLElement,
  widths: readonly SettingsCardWidth[],
  target: { readonly index: number; readonly behavior: ScrollBehavior },
): void {
  const view = { scrollLeft: deck.scrollLeft, width: deck.clientWidth };
  const box = layoutColumns(widths, view.width).boxes[target.index];
  const left = box === undefined ? null : scrollLeftToShow(box, view);
  if (left !== null) {
    deck.scrollTo({ left, behavior: target.behavior });
  }
}

/** 焦点放进最右边那列。 */
export function focusLastColumn(deck: HTMLElement): void {
  focusInto([...deck.querySelectorAll(COLUMN_SELECTOR)].at(-1) ?? null);
}

/** 用方向键走到了没露全的一列：整排滚过去。第一张卡一直露着，不用滚。 */
export function revealFocusedColumn(deck: HTMLElement, widths: readonly SettingsCardWidth[]): void {
  const columns = [...deck.querySelectorAll(COLUMN_SELECTOR)];
  const focusedIndex = columns.findIndex((column) => column.contains(document.activeElement));
  revealColumn(deck, widths, { index: focusedIndex - 1, behavior: SMOOTH });
}

/** 往右开了一张就滚过去；没有组件能接就在底部提示。换页签从最左边看起；重新打开设置时停在最右边那张。 */
export function useArrivals(
  deckRef: RefObject<HTMLDivElement | null>,
  state: SettingsPageState,
): void {
  const { runtime } = useWorkbench();
  const text = useText(messages);
  const showToast = useUi((ui) => ui.showToast);
  const [arrival, setArrival] = useState<{ readonly cardId: CardId } | null>(null);
  const latestRef = useRef(state);
  useLayoutEffect(() => {
    latestRef.current = state;
  }, [state]);
  useLayoutEffect(() => {
    const widths = widthsOf(latestRef.current);
    if (deckRef.current !== null) {
      revealColumn(deckRef.current, widths, { index: widths.length - 1, behavior: INSTANT });
    }
  }, [deckRef]);
  const shownTabRef = useRef(state.activeTabId);
  useLayoutEffect(() => {
    if (shownTabRef.current !== state.activeTabId && deckRef.current !== null) {
      shownTabRef.current = state.activeTabId;
      deckRef.current.scrollLeft = 0;
    }
  }, [deckRef, state.activeTabId]);
  useEffect(
    () =>
      runtime.settings.subscribeOpens((event: SettingsOpenEvent) => {
        if (event.status === 'arrived') {
          // 每次都是新对象：同一张卡再到一次也滚
          setArrival({ cardId: event.cardId });
        } else if (event.reason === 'no-acceptor') {
          showToast(text.noAcceptor, { tone: WARN });
        }
      }),
    [runtime, showToast, text],
  );
  useEffect(() => {
    const deck = deckRef.current;
    const { columns } = latestRef.current;
    if (arrival === null || deck === null) {
      return;
    }
    const index = columns.findIndex((column) =>
      column.cards.some((card) => card.id === arrival.cardId),
    );
    revealColumn(deck, widthsOf(latestRef.current), { index, behavior: SMOOTH });
  }, [deckRef, arrival]);
}
