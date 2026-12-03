import type { CanvasHandle, CardState, TabState, WorkbenchRuntime } from '@openatelier/client-core';
import { formatMessage, type DisplayText } from '@openatelier/sdk';
import { useDisplayText, useText } from '@openatelier/ui';
import { useMemo } from 'react';
import { useCanvasEnvironment } from '../canvas/canvas-environment.ts';
import { useReportFailure } from '../command-feedback.ts';
import { messages } from '../messages.ts';
import { useUi, type ConfirmRequest, type Toast } from '../ui-store.ts';
import { useWorkbench } from '../workbench-context.ts';
import { currentTabState, readTabDisplay } from './tab-display.ts';

/** 卡片标题栏上的操作；改布局的都是画布模型的命令，失败了给一条提示。 */
export interface CardActions {
  readonly closeTab: (tab: TabState) => void;
  readonly closeCard: (card: CardState) => void;
  readonly togglePin: (card: CardState) => void;
  readonly toggleMaximize: (card: CardState) => void;
  readonly activateTab: (tab: TabState) => void;
  /** 跑一条命令，失败时提示「操作没成功」。 */
  readonly run: (command: Promise<unknown>) => void;
}

interface ActionDependencies {
  readonly runtime: WorkbenchRuntime;
  readonly canvas: CanvasHandle;
  readonly currentViewCol: () => number;
  readonly text: Readonly<Record<keyof ReturnType<typeof messages.pick>, string>>;
  readonly display: (text: DisplayText) => string;
  readonly askToConfirm: (request: ConfirmRequest) => void;
  readonly showToast: (text: string, tone?: Toast['tone']) => void;
  readonly reportFailure: (error: unknown) => void;
}

// 关有未保存改动的页签前先确认：关掉就没了，这是会丢数据的操作
function closeAfterConfirming(
  dependencies: ActionDependencies,
  tabs: readonly TabState[],
  close: () => void,
): void {
  const { runtime, text, display } = dependencies;
  const dirtyTitles = tabs
    .map((tab) => readTabDisplay(runtime, tab, currentTabState(runtime, tab)))
    .filter((tabDisplay) => tabDisplay.isDirty)
    .map((tabDisplay) => display(tabDisplay.title));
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

function createCardActions(dependencies: ActionDependencies): CardActions {
  const { canvas, text, showToast } = dependencies;
  const run = (command: Promise<unknown>): void => {
    command.catch(dependencies.reportFailure);
  };
  // 滚动位置是滚动停下后才写进模型的，改布局时按视口此刻的位置算
  const viewCol = (): number => dependencies.currentViewCol();
  const warnIfZoneFull = (status: string): void => {
    if (status === 'zone-full') {
      showToast(text.pinZoneFull, 'warn');
    }
  };
  return {
    run,
    closeTab: (tab) =>
      closeAfterConfirming(dependencies, [tab], () =>
        run(canvas.dispatch('closeTab', { tabId: tab.id, viewCol: viewCol() })),
      ),
    closeCard: (card) =>
      closeAfterConfirming(dependencies, card.tabs, () =>
        run(canvas.dispatch('closeCard', { cardId: card.id, viewCol: viewCol() })),
      ),
    activateTab: (tab) => run(canvas.dispatch('activateTab', { tabId: tab.id })),
    toggleMaximize: (card) => {
      const isMaximized = canvas.getState().maximizedCardId === card.id;
      run(canvas.dispatch('maximizeCard', { cardId: isMaximized ? null : card.id }));
    },
    togglePin: (card) => {
      run(
        canvas
          .dispatch('pinCard', { cardId: card.id, isPinned: !card.isPinned, viewCol: viewCol() })
          .then(warnIfZoneFull),
      );
    },
  };
}

/** 卡片标题栏上的操作。关有未保存改动的页签前先确认。 */
export function useCardActions(): CardActions {
  const { runtime } = useWorkbench();
  const { canvas, currentViewCol } = useCanvasEnvironment();
  const text = useText(messages);
  const display = useDisplayText();
  const askToConfirm = useUi((state) => state.askToConfirm);
  const showToast = useUi((state) => state.showToast);
  const reportFailure = useReportFailure();
  return useMemo(
    () =>
      createCardActions({
        runtime,
        canvas,
        currentViewCol,
        text,
        display,
        askToConfirm,
        showToast,
        reportFailure,
      }),
    [runtime, canvas, currentViewCol, text, display, askToConfirm, showToast, reportFailure],
  );
}
