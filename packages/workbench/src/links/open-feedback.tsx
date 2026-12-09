import type { TabState, WorkbenchRuntime } from '@openatelier/client-core';
import { formatMessage, type CanvasId, type TabId } from '@openatelier/sdk';
import { useDisplayText, useText } from '@openatelier/ui';
import { useEffect, type ReactNode } from 'react';
import { messages } from '../messages.ts';
import { useUi } from '../ui-store.ts';
import { useWorkbench } from '../workbench-context.ts';
import { kindTitle, tabOf } from './link-display.ts';

const WARN = 'warn';

// 发起这次打开的页签：取它在 opens 里给这种场景写的说法
function openerOf(
  runtime: WorkbenchRuntime,
  event: { readonly canvasId: CanvasId; readonly sourceTabId: TabId },
): TabState | undefined {
  const state = runtime.canvas(event.canvasId)?.getState();
  return state === undefined ? undefined : tabOf(state, event.sourceTabId);
}

/**
 * 按规则打开之后整个工作台层面的提示（需求 0003）：没有卡片能显示、「选择已有」的卡不在了自动改了规则，
 * 底部提示一次；落在不在前台的画布上，图标栏那张画布的图标上加提示点，切过去就消失。
 * 只管提示，不画东西；到达提示、滚过去由那张画布自己做。
 */
export function OpenFeedback(): ReactNode {
  const { runtime } = useWorkbench();
  const text = useText(messages);
  const display = useDisplayText();
  const showToast = useUi((state) => state.showToast);
  const hintCanvas = useUi((state) => state.hintCanvas);
  const clearCanvasHint = useUi((state) => state.clearCanvasHint);
  useEffect(
    () =>
      runtime.subscribeOpens((event) => {
        if (event.status === 'rejected') {
          if (event.reason === 'no-acceptor') {
            showToast(text.noAcceptor, WARN);
          }
          return;
        }
        if (event.isFallback) {
          const kind = display(kindTitle(runtime, openerOf(runtime, event), event.kind));
          showToast(formatMessage(text.existingFellBack, { kind }), WARN);
        }
        const isActiveCanvas = event.canvasId === runtime.canvasList.getState().activeCanvasId;
        // 设置盖着时当前画布也看不见
        if (!isActiveCanvas || runtime.settings.getState().isOpen) {
          hintCanvas(event.canvasId);
        }
      }),
    [runtime, text, display, showToast, hintCanvas],
  );
  useEffect(() => {
    const clearActive = (): void => {
      const { activeCanvasId } = runtime.canvasList.getState();
      if (activeCanvasId !== null && !runtime.settings.getState().isOpen) {
        clearCanvasHint(activeCanvasId);
      }
    };
    clearActive();
    const stopFollowingList = runtime.canvasList.subscribe(clearActive);
    const stopFollowingSettings = runtime.settings.subscribe(clearActive);
    return () => {
      stopFollowingList();
      stopFollowingSettings();
    };
  }, [runtime, clearCanvasHint]);
  return null;
}
