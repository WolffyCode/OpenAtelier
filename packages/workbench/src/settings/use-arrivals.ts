import type { SettingsOpenEvent, SettingsPageState } from '@openatelier/client-core';
import type { CardId, SettingsCardWidth } from '@openatelier/sdk';
import { useText, overlaysContract } from '@openatelier/ui';
import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { messages } from '../messages.ts';
import { COLUMN_SELECTOR, focusInto } from './card-navigation.ts';
import { layoutColumns, scrollLeftToShow } from './settings-geometry.ts';
import { useSettingsRuntime } from './settings-runtime.ts';
import { useShellService } from '../shell-service.ts';

const SMOOTH: ScrollBehavior = 'smooth';
const INSTANT: ScrollBehavior = 'instant';
const WARN = 'warn';
const SCROLL_END = 'scrollend';
const WHEEL = 'wheel';
/** 等这么久还没收到 scrollend（浏览器没发、或者根本没滚起来）就不等了，撤掉监听。 */
const SETTLE_WAIT_MS = 2000;

/** 现在开着的各列是哪档宽度。 */
export function widthsOf(state: SettingsPageState): readonly SettingsCardWidth[] {
  return state.columns.map((column) => column.width);
}

/** 让第 `index` 列整个露出来；回这次有没有滚（已经整个露着就不滚）。 */
function revealColumn(
  deck: HTMLElement,
  widths: readonly SettingsCardWidth[],
  target: { readonly index: number; readonly behavior: ScrollBehavior },
): boolean {
  const view = { scrollLeft: deck.scrollLeft, width: deck.clientWidth };
  const box = layoutColumns(widths, view.width).boxes[target.index];
  const left = box === undefined ? null : scrollLeftToShow(box, view);
  if (left !== null) {
    deck.scrollTo({ left, behavior: target.behavior });
  }
  return left !== null;
}

// 每一排卡还挂着的补位（撤掉它的函数）：方向键走列时先撤掉，免得它的 scrollend 把那一排拽回新开的卡
const pendingSettles = new WeakMap<HTMLElement, () => void>();

/**
 * 平滑滚过去会被半路打断：开卡后马上在新卡里打字，浏览器为了露出输入框自己滚一下，平滑滚动就停在「输入框刚露全」的地方，
 * 卡右边连同底下的按钮被裁掉（需求 0257 量出来的）。滚动停下时那一列还没整个露出来，就立刻补到位，只补这一次。
 * 等不到 scrollend 就到点撤掉；回撤掉的函数（新卡又来了、设置关了时调）。`columnOf` 在停下那一刻再找这张卡在第几列，卡已经关了是 -1，不补。
 * 半路你自己用滚轮滚了：照你的来，不补（不拦按下、按键：点进输入框、打字也会触发它们，正是要补的那种）；用方向键走列也不补
 * （{@link revealFocusedColumn} 先撤）。
 */
function settleAfterScroll(
  deck: HTMLElement,
  columnOf: () => { readonly widths: readonly SettingsCardWidth[]; readonly index: number },
): () => void {
  const stop = (): void => {
    deck.removeEventListener(SCROLL_END, settle);
    deck.removeEventListener(WHEEL, stop);
    clearTimeout(timer);
    if (pendingSettles.get(deck) === stop) {
      pendingSettles.delete(deck);
    }
  };
  const settle = (): void => {
    stop();
    const { widths, index } = columnOf();
    if (index !== -1) {
      revealColumn(deck, widths, { index, behavior: INSTANT });
    }
  };
  const timer = setTimeout(stop, SETTLE_WAIT_MS);
  deck.addEventListener(SCROLL_END, settle);
  deck.addEventListener(WHEEL, stop, { passive: true });
  pendingSettles.get(deck)?.();
  pendingSettles.set(deck, stop);
  return stop;
}

/** 焦点放进最右边那列。 */
export function focusLastColumn(deck: HTMLElement): void {
  focusInto([...deck.querySelectorAll(COLUMN_SELECTOR)].at(-1) ?? null);
}

/** 用方向键走到了没露全的一列：整排滚过去。第一张卡一直露着，不用滚。 */
export function revealFocusedColumn(deck: HTMLElement, widths: readonly SettingsCardWidth[]): void {
  const columns = [...deck.querySelectorAll(COLUMN_SELECTOR)];
  const focusedIndex = columns.findIndex((column) => column.contains(document.activeElement));
  pendingSettles.get(deck)?.();
  revealColumn(deck, widths, { index: focusedIndex - 1, behavior: SMOOTH });
}

/** 往右开了一张就滚过去；没有组件能接就在底部提示。换页签从最左边看起；重新打开设置时停在最右边那张。 */
export function useArrivals(
  deckRef: RefObject<HTMLDivElement | null>,
  state: SettingsPageState,
): void {
  const runtime = useSettingsRuntime();
  const text = useText(messages);
  const { showToast } = useShellService(overlaysContract);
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
          showToast(text.noAcceptor, WARN);
        }
      }),
    [runtime, showToast, text],
  );
  useEffect(() => {
    const deck = deckRef.current;
    if (arrival === null || deck === null) {
      return undefined;
    }
    // 停下那一刻再找一次：卡可能已经关了、挪了列
    const columnOf = () => {
      const { columns } = latestRef.current;
      const index = columns.findIndex((column) =>
        column.cards.some((card) => card.id === arrival.cardId),
      );
      return { widths: widthsOf(latestRef.current), index };
    };
    const isScrolling = revealColumn(deck, widthsOf(latestRef.current), {
      index: columnOf().index,
      behavior: SMOOTH,
    });
    return isScrolling ? settleAfterScroll(deck, columnOf) : undefined;
  }, [deckRef, arrival]);
}
