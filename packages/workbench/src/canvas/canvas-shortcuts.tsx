import { isOnGrid, type CardState, type WorkbenchRuntime } from '@openatelier/client-core';
import {
  SHELL_SHORTCUTS,
  type CardId,
  type ShellShortcut,
  type ShortcutOverrides,
  type ShortcutScope,
} from '@openatelier/sdk';
import { isInShortcutPopup, useKeyboardSettings, type CollectScopes } from '@openatelier/ui';
import { useEffect, useMemo, useState } from 'react';
import type { StoreApi } from 'zustand/vanilla';
import { useCardActions, type CardActions } from '../card/card-actions.ts';
import { cardElementIn } from '../drag/card-element.ts';
import { pluginGlobalBindings, shellBinding } from '../shortcuts/shell-bindings.ts';
import { BLOCKING_POPUP, usePageScopes } from '../shortcuts/workbench-shortcuts.tsx';
import { useUiStore, type UiState } from '../ui-store.ts';
import { useWorkbench } from '../workbench-context.ts';
import { useCanvasEnvironment, type CanvasEnvironment } from './canvas-environment.ts';
import { scrollCardIntoView } from './reveal-card.ts';

// 全屏归窗口：Mac 客户端主进程在页面之前截下它，浏览器页面由 apps/web 处理（需求 0025）；设置的两条不归画布（需求 0048）
type CanvasShortcut = Exclude<
  ShellShortcut,
  'toggleFullScreen' | 'openSettings' | 'searchSettings'
>;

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

function cardWithId(context: ShortcutContext, cardId: string | null): CardState | undefined {
  return context.environment.canvas.getState().cards.find((card) => card.id === cardId);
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
  focused: CardState | undefined,
  side: 'right' | 'bottom',
): Promise<void> {
  const { runtime, environment } = context;
  const { canvas, canvasId } = environment;
  if (canvas.getState().maximizedCardId !== null) {
    await canvas.dispatch('maximizeCard', { cardId: null });
  }
  const beside = focused?.status === 'normal' ? { targetCardId: focused.id, side } : undefined;
  const { cardId } = await runtime.createBlankCard({
    canvasId,
    beside,
    viewCol: environment.currentViewCol(),
  });
  revealAndFocus(context, cardId);
}

/** ⌘]、⌘[：按画布上的顺序换焦点卡，到头了绕回来。有放大的卡时不换。 */
function focusNeighbor(
  context: ShortcutContext,
  focused: CardState | undefined,
  step: number,
): void {
  const state = context.environment.canvas.getState();
  if (state.maximizedCardId !== null || state.cards.length === 0) {
    return;
  }
  const ordered = cardsInOrder(state.cards);
  const current = ordered.findIndex((card) => card.id === focused?.id);
  // 没有焦点卡时，往后换到第一张，往前换到最后一张；at() 认负数，往前越过第一张就绕到最后一张
  const indexWithoutFocus = step > 0 ? 0 : -1;
  const nextIndex = current === -1 ? indexWithoutFocus : (current + step) % ordered.length;
  const next = ordered.at(nextIndex);
  if (next !== undefined) {
    revealAndFocus(context, next.id);
  }
}

/** ⇧⌘↩：放大焦点卡，再按一次还原；没有焦点卡时还原放大着的那张。 */
function toggleMaximize(context: ShortcutContext, focused: CardState | undefined): void {
  const state = context.environment.canvas.getState();
  const maximized = state.cards.find((card) => card.id === state.maximizedCardId);
  const target = focused ?? maximized;
  if (target !== undefined) {
    context.actions.toggleMaximize(target);
  }
}

/** ⌘T：在焦点卡里加一个空白页签并切过去。 */
function addBlankTab(context: ShortcutContext, focused: CardState | undefined): void {
  if (focused !== undefined) {
    context.actions.addBlankTab(focused);
  }
}

/** ⌘W：关掉焦点卡当前的页签，跟点页签上的 × 一样（有未保存的、有联动的先确认）。 */
function closeActiveTab(context: ShortcutContext, focused: CardState | undefined): void {
  const activeTab = focused?.tabs.find((tab) => tab.id === focused.activeTabId);
  if (activeTab !== undefined) {
    context.actions.closeTab(activeTab);
  }
}

type ShortcutAction = (context: ShortcutContext, focused: CardState | undefined) => void;

const SHORTCUT_ACTIONS: Readonly<Record<CanvasShortcut, ShortcutAction>> = {
  newCardRight: (context, focused) =>
    context.actions.run(createBlankCardBeside(context, focused, 'right')),
  newCardBelow: (context, focused) =>
    context.actions.run(createBlankCardBeside(context, focused, 'bottom')),
  toggleMaximize,
  nextCard: (context, focused) => focusNeighbor(context, focused, 1),
  previousCard: (context, focused) => focusNeighbor(context, focused, -1),
  newTab: addBlankTab,
  closeTab: closeActiveTab,
};

/** 作用在画布上的外壳快捷键；设置盖着画布时它们截下、不做事。 */
export const CANVAS_SHORTCUTS: readonly CanvasShortcut[] = [
  'newCardRight',
  'newCardBelow',
  'toggleMaximize',
  'nextCard',
  'previousCard',
  'newTab',
  'closeTab',
];

/** 外壳的一层：焦点卡那一层或者全局那一层的快捷键，作用在 `focused` 上。 */
function shellScope(
  layer: 'global' | 'card',
  overrides: ShortcutOverrides,
  run: (shortcut: CanvasShortcut) => void,
): ShortcutScope {
  const bindings = CANVAS_SHORTCUTS.filter(
    (shortcut) => SHELL_SHORTCUTS[shortcut].layer === layer,
  ).map((shortcut) => shellBinding(shortcut, overrides, () => run(shortcut)));
  return { layer, isBlocking: false, bindings };
}

const CARD_SELECTOR = '[data-card-id]';

/**
 * 画布那几层（需求 0045），从里到外：焦点所在的卡里组件画的弹层 → 这张卡当前页签的组件 → 焦点卡 → 全局（外壳的，
 * 加上插件登记的，需求 0089）。焦点不在卡里时焦点卡是最后点过的那张，这时没有页签内容那一层。
 */
function canvasScopes(context: ShortcutContext, overrides: ShortcutOverrides): CollectScopes {
  return (target, scopeOf) => {
    const cardInFocus = cardWithId(
      context,
      target?.closest(CARD_SELECTOR)?.getAttribute('data-card-id') ?? null,
    );
    const focused = cardInFocus ?? cardWithId(context, context.ui.getState().focusedCardId);
    const run = (shortcut: CanvasShortcut): void => SHORTCUT_ACTIONS[shortcut](context, focused);
    const popup = cardInFocus !== undefined && isInShortcutPopup(target) ? [BLOCKING_POPUP] : [];
    const content = cardInFocus === undefined ? undefined : scopeOf(cardInFocus.activeTabId);
    const shellGlobal = shellScope('global', overrides, run);
    const global: ShortcutScope = {
      ...shellGlobal,
      bindings: [...shellGlobal.bindings, ...pluginGlobalBindings(context.runtime, overrides)],
    };
    return [
      ...popup,
      ...(content === undefined ? [] : [content]),
      shellScope('card', overrides, run),
      global,
    ];
  };
}

/**
 * 画布挂上时（从设置回来、切回这张画布）焦点没落在别处，就还给离开前的那张焦点卡：它的快捷键接着能用，
 * 不用先点一下（需求 0048）。
 */
function useFocusOnReturn(context: ShortcutContext): void {
  // 只在挂上的那一下做：之后环境换了（改窗口大小）不该再抢焦点
  const [mounted] = useState(context);
  useEffect(() => {
    const { focusedCardId } = mounted.ui.getState();
    const focusedCard = cardWithId(mounted, focusedCardId);
    if (focusedCard !== undefined && document.activeElement === document.body) {
      focusWhenDrawn(mounted.environment, focusedCard.id, FOCUS_WAIT_FRAMES);
    }
  }, [mounted]);
}

/**
 * 外壳的快捷键（需求 0025、0045）：把画布那几层登记给工作台的按键分发。输入法组字、开着菜单和确认框、拖动中都由分发处理；
 * 全屏键不在这里。
 */
export function CanvasShortcuts(): null {
  const { runtime } = useWorkbench();
  const environment = useCanvasEnvironment();
  const actions = useCardActions();
  const ui = useUiStore();
  const { overrides } = useKeyboardSettings();
  const collect = useMemo(
    () => canvasScopes({ runtime, environment, actions, ui }, overrides),
    [runtime, environment, actions, ui, overrides],
  );
  usePageScopes(collect);
  useFocusOnReturn({ runtime, environment, actions, ui });
  return null;
}
