import { isOnGrid, type CardState, type WorkbenchRuntime } from '@openatelier/client-core';
import { shellShortcutOf, type CardId, type ShellShortcut } from '@openatelier/sdk';
import { useEffect } from 'react';
import type { StoreApi } from 'zustand/vanilla';
import { useCardActions, type CardActions } from '../card/card-actions.ts';
import { cardElementIn } from '../drag/card-element.ts';
import { isPointerDragging } from '../drag/pointer-drag.ts';
import { useUiStore, type UiState } from '../ui-store.ts';
import { useWorkbench } from '../workbench-context.ts';
import { useCanvasEnvironment, type CanvasEnvironment } from './canvas-environment.ts';
import { scrollCardIntoView } from './reveal-card.ts';

// 全屏归窗口：Mac 客户端主进程在页面之前截下它，浏览器页面由 apps/web 处理（需求 0025）
type CanvasShortcut = Exclude<ShellShortcut, 'toggleFullScreen'>;

// ⌘] ⌘[ 换焦点的顺序：普通卡、固定卡、悬浮卡
const STATUS_ORDER = ['normal', 'pinned', 'floating'] as const;
// 新卡、换到的卡可能还在屏幕外没画出来（只画眼前的卡，需求 0023），画布滚过去以后才有元素可聚焦；
// 平滑滚动一般半秒内到，多等一倍
const FOCUS_WAIT_FRAMES = 60;

interface ShortcutContext {
  readonly runtime: WorkbenchRuntime;
  readonly environment: CanvasEnvironment;
  readonly actions: CardActions;
  readonly ui: StoreApi<UiState>;
}

function focusedCardOf(context: ShortcutContext): CardState | undefined {
  const { focusedCardId } = context.ui.getState();
  return context.environment.canvas.getState().cards.find((card) => card.id === focusedCardId);
}

/** 画布上的顺序：普通卡从左到右、同一列从上到下，再是固定卡，最后是悬浮卡。 */
function cardsInOrder(cards: readonly CardState[]): CardState[] {
  return STATUS_ORDER.flatMap((status) =>
    cards
      .filter((card) => card.status === status)
      .toSorted((first, second) => {
        if (!isOnGrid(first) || !isOnGrid(second)) {
          return 0;
        }
        return first.rect.col - second.rect.col || first.rect.row - second.rect.row;
      }),
  );
}

function focusWhenDrawn(environment: CanvasEnvironment, cardId: CardId, framesLeft: number): void {
  const element = cardElementIn(environment.areaRef.current, cardId);
  if (element !== null) {
    element.focus({ preventScroll: true });
    return;
  }
  if (framesLeft > 0) {
    requestAnimationFrame(() => focusWhenDrawn(environment, cardId, framesLeft - 1));
  }
}

/** 一张卡成为焦点卡：在屏幕外就把画布滚过去，键盘焦点也挪进它，它自己的快捷键马上能用。 */
function revealAndFocus(context: ShortcutContext, cardId: CardId): void {
  context.ui.getState().focusCard(cardId);
  const card = context.environment.canvas.getState().cards.find((each) => each.id === cardId);
  if (card !== undefined) {
    scrollCardIntoView(context.environment, card);
  }
  focusWhenDrawn(context.environment, cardId, FOCUS_WAIT_FRAMES);
}

/**
 * ⌘D、⇧⌘D：在焦点卡右边、下面的缝里插一张空白卡；焦点卡不是普通卡或者没有焦点卡时，在眼前这一屏找空位。
 * 有放大的卡时先还原，不然新卡藏在它后面。
 */
async function createBlankCardBeside(
  context: ShortcutContext,
  side: 'right' | 'bottom',
): Promise<void> {
  const { runtime, environment } = context;
  const { canvas, canvasId } = environment;
  if (canvas.getState().maximizedCardId !== null) {
    await canvas.dispatch('maximizeCard', { cardId: null });
  }
  const focused = focusedCardOf(context);
  const beside = focused?.status === 'normal' ? { targetCardId: focused.id, side } : undefined;
  const { cardId } = await runtime.createBlankCard({
    canvasId,
    beside,
    viewCol: environment.currentViewCol(),
  });
  revealAndFocus(context, cardId);
}

/** ⌘]、⌘[：按画布上的顺序换焦点卡，到头了绕回来。有放大的卡时不换。 */
function focusNeighbor(context: ShortcutContext, step: number): void {
  const state = context.environment.canvas.getState();
  if (state.maximizedCardId !== null || state.cards.length === 0) {
    return;
  }
  const ordered = cardsInOrder(state.cards);
  const { focusedCardId } = context.ui.getState();
  const current = ordered.findIndex((card) => card.id === focusedCardId);
  // 没有焦点卡时，往后换到第一张，往前换到最后一张；at() 认负数，往前越过第一张就绕到最后一张
  const indexWithoutFocus = step > 0 ? 0 : -1;
  const nextIndex = current === -1 ? indexWithoutFocus : (current + step) % ordered.length;
  const next = ordered.at(nextIndex);
  if (next !== undefined) {
    revealAndFocus(context, next.id);
  }
}

/** ⇧⌘↩：放大焦点卡，再按一次还原；没有焦点卡时还原放大着的那张。 */
function toggleMaximize(context: ShortcutContext): void {
  const state = context.environment.canvas.getState();
  const maximized = state.cards.find((card) => card.id === state.maximizedCardId);
  const target = focusedCardOf(context) ?? maximized;
  if (target !== undefined) {
    context.actions.toggleMaximize(target);
  }
}

/** ⌘T：在焦点卡里加一个空白页签并切过去。 */
function addBlankTab(context: ShortcutContext): void {
  const focused = focusedCardOf(context);
  if (focused !== undefined) {
    context.actions.addBlankTab(focused);
  }
}

/** ⌘W：关掉焦点卡当前的页签，跟点页签上的 × 一样（有未保存的、有联动的先确认）。 */
function closeActiveTab(context: ShortcutContext): void {
  const focused = focusedCardOf(context);
  const activeTab = focused?.tabs.find((tab) => tab.id === focused.activeTabId);
  if (activeTab !== undefined) {
    context.actions.closeTab(activeTab);
  }
}

const SHORTCUT_ACTIONS: Readonly<Record<CanvasShortcut, (context: ShortcutContext) => void>> = {
  newCardRight: (context) => context.actions.run(createBlankCardBeside(context, 'right')),
  newCardBelow: (context) => context.actions.run(createBlankCardBeside(context, 'bottom')),
  toggleMaximize,
  nextCard: (context) => focusNeighbor(context, 1),
  previousCard: (context) => focusNeighbor(context, -1),
  newTab: addBlankTab,
  closeTab: closeActiveTab,
};

/**
 * 外壳的快捷键（需求 0025）：在捕获阶段先拿到按键，外壳占用的键截下来不往下传（卡片、文字框、浏览器和
 * Mac 客户端的默认菜单都拿不到），再对焦点卡做事。输入法组字时不算；开着菜单、确认框，或者正拖着东西时
 * 照样截下，但不做事。全屏键不在这里。
 */
export function CanvasShortcuts(): null {
  const { runtime } = useWorkbench();
  const environment = useCanvasEnvironment();
  const actions = useCardActions();
  const ui = useUiStore();
  useEffect(() => {
    const context: ShortcutContext = { runtime, environment, actions, ui };
    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.isComposing) {
        return;
      }
      const shortcut = shellShortcutOf(event);
      if (shortcut === undefined || shortcut === 'toggleFullScreen') {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      const { menu, confirmation } = ui.getState();
      const isBusy = menu !== null || confirmation !== null || isPointerDragging();
      if (!isBusy) {
        SHORTCUT_ACTIONS[shortcut](context);
      }
    };
    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, [runtime, environment, actions, ui]);
  return null;
}
