import type { TabState } from '@openatelier/client-core';
import {
  formatMessage,
  type CanvasId,
  type TabId,
  settingsEntryContract,
  isSettingsOpenNow,
  subscribeSettingsOpen,
} from '@openatelier/sdk';
import { overlaysContract, useDisplayText, useText } from '@openatelier/ui';
import { useEffect, type ReactNode } from 'react';
import { canvasMessages } from '../canvas/canvas-messages.ts';
import { useCanvasUi } from '../canvas/canvas-ui-store.ts';
import { kindTitle, tabOf } from './link-display.ts';
import { useCanvasRuntime, type CanvasRuntime } from '../canvas/canvas-runtime.ts';
import { useShellService } from '../shell-service.ts';
import { useTabDisplaySources } from '../card/tab-display.ts';

const WARN = 'warn';

// 发起这次打开的页签：取它在 opens 里给这种场景写的说法
function openerOf(
  runtime: CanvasRuntime,
  event: { readonly canvasId: CanvasId; readonly sourceTabId: TabId },
): TabState | undefined {
  const state = runtime.canvas(event.canvasId)?.getState();
  return state === undefined ? undefined : tabOf(state, event.sourceTabId);
}

/**
 * 按规则打开之后整个工作台层面的提示（需求 0003）：没有卡片能显示、「选择已有」的卡不在了自动改了规则，
 * 底部提示一次；落在不在前台的画布上，浮岛的画布按钮和画布列表里那一行上加提示点，切过去就消失；不是用户亲手开的记一个边缘胶囊。
 * 只管提示，不画东西；到达提示、滚过去由那张画布自己做。
 */
export function OpenFeedback(): ReactNode {
  const runtime = useCanvasRuntime();
  const sources = useTabDisplaySources();
  const settings = useShellService(settingsEntryContract);
  const text = useText(canvasMessages);
  const display = useDisplayText();
  const { showToast } = useShellService(overlaysContract);
  const hintCanvas = useCanvasUi((state) => state.hintCanvas);
  const clearCanvasHint = useCanvasUi((state) => state.clearCanvasHint);
  const addBeacon = useCanvasUi((state) => state.addBeacon);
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
          const kind = display(kindTitle(sources, openerOf(runtime, event), event.kind));
          showToast(formatMessage(text.existingFellBack, { kind }), WARN);
        }
        // 不是用户亲手开的，镜头不跟：那张画布画出来时卡不在眼前，就在边上朝它出胶囊（需求 0190）
        if (!event.isUserInitiated) {
          addBeacon({
            canvasId: event.canvasId,
            cardId: event.cardId,
            tabId: event.tabId,
            isNewCard: event.isNewCard,
          });
        }
        const isActiveCanvas = event.canvasId === runtime.canvasList.getState().activeCanvasId;
        // 设置盖着时当前画布也看不见
        if (!isActiveCanvas || isSettingsOpenNow(settings)) {
          hintCanvas(event.canvasId);
        }
      }),
    [runtime, sources, settings, text, display, showToast, hintCanvas, addBeacon],
  );
  useEffect(() => {
    const clearActive = (): void => {
      const { activeCanvasId } = runtime.canvasList.getState();
      if (activeCanvasId !== null && !isSettingsOpenNow(settings)) {
        clearCanvasHint(activeCanvasId);
      }
    };
    clearActive();
    const stopFollowingList = runtime.canvasList.subscribe(clearActive);
    // 设置变成插件以后工作台挂上时它可能还没起来：提供方不在时不订、不抛，来了再订（0283 审核 M1）
    const stopFollowingSettings = subscribeSettingsOpen(settings, clearActive);
    return () => {
      stopFollowingList();
      stopFollowingSettings();
    };
  }, [runtime, settings, clearCanvasHint]);
  return null;
}
