import type { CanvasState, CardState, TabState } from '@openatelier/client-core';
import { formatMessage, type CardId, type DisplayText, type TabId } from '@openatelier/sdk';
import {
  notificationsContract,
  overlaysContract,
  useDisplayText,
  useText,
  type ConfirmRequest,
} from '@openatelier/ui';
import { useMemo } from 'react';
import { useCanvasEnvironment, type CanvasEnvironment } from '../canvas/canvas-environment.ts';
import { revealCard } from '../canvas/reveal-card.ts';
import { linkedCloseRequest } from '../links/close-confirmation.ts';
import { canvasMessages } from '../canvas/canvas-messages.ts';
import { useCanvasUi } from '../canvas/canvas-ui-store.ts';
import { tabDisplayNow, useTabDisplaySources, type TabDisplaySources } from './tab-display.ts';
import { useCanvasRuntime, type CanvasRuntime } from '../canvas/canvas-runtime.ts';
import { useShellService } from '../shell-service.ts';

/** 卡片标题栏上的操作；改布局的都是画布模型的命令，失败了给一条提示。 */
export interface CardActions {
  readonly closeTab: (tab: TabState) => void;
  readonly closeCard: (card: CardState) => void;
  /** 这个页签所在的卡只留它；要关的里有未保存的先确认（需求 0075）。 */
  readonly closeOtherTabs: (tab: TabState) => void;
  readonly toggleMaximize: (card: CardState) => void;
  /**
   * 选中一张卡（蓝边框）并排到最上面（需求 0186）：点卡、拖卡、⌘] ⌘[、⌘D 都走这里，选中就置顶；
   * 已经独自在最上面就不发命令。
   */
  readonly select: (cardId: CardId) => void;
  readonly activateTab: (tab: TabState) => void;
  /** 在卡里加一个空白页签并切过去（标题栏的「+」和「新增页签」）。 */
  readonly addBlankTab: (card: CardState) => void;
  /** 空白页签里点了宫格的一格：把它原地换成这种卡片。 */
  readonly fillBlankTab: (tabId: TabId, cardTypeId: string) => void;
  /** 页签条上这个页签（只有一个页签时是标题栏的标题）原地变成输入框改名（需求 0151）；空白页签不改名。 */
  readonly startRenamingTab: (tab: TabState) => void;
  /** 给页签改别名；`null` 是去掉别名、显示回原名（页签菜单的「恢复原名」）。 */
  readonly renameTab: (tab: TabState, alias: string | null) => void;
  /** 跑一条命令，失败时提示「操作没成功」。 */
  readonly run: (command: Promise<unknown>) => void;
}

interface ActionDependencies {
  readonly runtime: CanvasRuntime;
  readonly sources: TabDisplaySources;
  readonly environment: CanvasEnvironment;
  readonly text: Readonly<Record<keyof ReturnType<typeof canvasMessages.pick>, string>>;
  readonly display: (text: DisplayText) => string;
  readonly askToConfirm: (request: ConfirmRequest) => void;
  readonly focusCard: (cardId: CardId) => void;
  readonly startRenaming: (tabId: TabId) => void;
  readonly reportFailure: (error: unknown) => void;
}

function dirtyTitlesOf(dependencies: ActionDependencies, tabs: readonly TabState[]): string[] {
  const { sources, display } = dependencies;
  return tabs
    .map((tab) => tabDisplayNow(sources, tab))
    .filter((tabDisplay) => tabDisplay.isDirty)
    .map((tabDisplay) => display(tabDisplay.title));
}

// 关有未保存改动的页签前先确认：关掉就没了，这是会丢数据的操作
function closeAfterConfirming(
  dependencies: ActionDependencies,
  tabs: readonly TabState[],
  close: () => void,
): void {
  const { text } = dependencies;
  const dirtyTitles = dirtyTitlesOf(dependencies, tabs);
  if (dirtyTitles.length === 0) {
    close();
    return;
  }
  dependencies.askToConfirm({
    title: text.confirmCloseTitle,
    body: formatMessage(text.confirmCloseBody, { titles: dirtyTitles.join('、') }),
    confirmLabel: text.confirmClose,
    isDanger: true,
    onConfirm: close,
  });
}

// 卡要整个没了（点卡的关闭，或者关它最后一个页签）：跟别的卡有联动就先说清楚关联着谁、被谁关联（需求 0003），
// 未保存的页签在同一个框里一起说；没有联动就只管未保存的
function closeCardAfterConfirming(
  dependencies: ActionDependencies,
  card: CardState,
  close: () => void,
): void {
  const linked = linkedCloseRequest({
    sources: dependencies.sources,
    state: dependencies.environment.canvas.getState(),
    card,
    text: dependencies.text,
    display: dependencies.display,
    dirtyTitles: dirtyTitlesOf(dependencies, card.tabs),
  });
  if (linked === undefined) {
    closeAfterConfirming(dependencies, card.tabs, close);
    return;
  }
  dependencies.askToConfirm({ ...linked, onConfirm: close });
}

function cardOfTab(state: CanvasState, tabId: TabId): CardState | undefined {
  return state.cards.find((card) => card.tabs.some(({ id }) => id === tabId));
}

// 关东西的那几个操作：关之前按要关掉什么确认——有未保存的、卡整个要没了又跟别的卡有联动的
function closingActionsOf(
  dependencies: ActionDependencies,
  run: (command: Promise<unknown>) => void,
): Pick<CardActions, 'closeTab' | 'closeOtherTabs' | 'closeCard'> {
  const { canvas } = dependencies.environment;
  return {
    closeTab: (tab) => {
      const close = (): void => run(canvas.dispatch('closeTab', { tabId: tab.id }));
      const card = cardOfTab(canvas.getState(), tab.id);
      if (card?.tabs.length === 1) {
        closeCardAfterConfirming(dependencies, card, close);
        return;
      }
      closeAfterConfirming(dependencies, [tab], close);
    },
    closeOtherTabs: (tab) => {
      const others = cardOfTab(canvas.getState(), tab.id)?.tabs.filter(({ id }) => id !== tab.id);
      closeAfterConfirming(dependencies, others ?? [], () =>
        run(canvas.dispatch('closeOtherTabs', { tabId: tab.id })),
      );
    },
    closeCard: (card) =>
      closeCardAfterConfirming(dependencies, card, () =>
        run(canvas.dispatch('closeCard', { cardId: card.id })),
      ),
  };
}

function createCardActions(dependencies: ActionDependencies): CardActions {
  const { environment, runtime } = dependencies;
  const { canvas, canvasId } = environment;
  const run = (command: Promise<unknown>): void => {
    command.catch(dependencies.reportFailure);
  };
  return {
    run,
    ...closingActionsOf(dependencies, run),
    activateTab: (tab) => run(canvas.dispatch('activateTab', { tabId: tab.id })),
    addBlankTab: (card) => run(runtime.addBlankTab({ canvasId, cardId: card.id })),
    // 刚新增的空白卡选了类型会长到那种卡的大小（0153、0132），长大后看不全就把镜头跟过去（需求 0190）
    fillBlankTab: (tabId, cardTypeId) =>
      run(
        runtime.fillBlankTab({ canvasId, tabId, cardTypeId }).then(() => {
          const grown = cardOfTab(canvas.getState(), tabId);
          if (grown !== undefined) {
            revealCard(environment, grown);
          }
        }),
      ),
    startRenamingTab: (tab) => {
      if (tab.kind === 'content') {
        dependencies.startRenaming(tab.id);
      }
    },
    renameTab: (tab, alias) => run(canvas.dispatch('renameTab', { tabId: tab.id, alias })),
    select: (cardId) => {
      dependencies.focusCard(cardId);
      const { cards } = canvas.getState();
      const card = cards.find((each) => each.id === cardId);
      const isAloneOnTop =
        card === undefined || cards.every((other) => other.id === cardId || other.z < card.z);
      if (!isAloneOnTop) {
        run(canvas.dispatch('raiseCard', { cardId }));
      }
    },
    toggleMaximize: (card) => {
      const isMaximized = canvas.getState().maximizedCardId === card.id;
      run(canvas.dispatch('maximizeCard', { cardId: isMaximized ? null : card.id }));
    },
  };
}

/** 卡片标题栏上的操作。关有未保存改动的页签前先确认。 */
export function useCardActions(): CardActions {
  const runtime = useCanvasRuntime();
  const sources = useTabDisplaySources();
  const environment = useCanvasEnvironment();
  const text = useText(canvasMessages);
  const display = useDisplayText();
  const { askToConfirm } = useShellService(overlaysContract);
  const startRenaming = useCanvasUi((state) => state.startRenaming);
  const focusCard = useCanvasUi((state) => state.focusCard);
  const { reportFailure } = useShellService(notificationsContract);
  return useMemo(
    () =>
      createCardActions({
        runtime,
        sources,
        environment,
        text,
        display,
        askToConfirm,
        focusCard,
        startRenaming,
        reportFailure,
      }),
    [
      runtime,
      sources,
      environment,
      text,
      display,
      askToConfirm,
      focusCard,
      startRenaming,
      reportFailure,
    ],
  );
}
