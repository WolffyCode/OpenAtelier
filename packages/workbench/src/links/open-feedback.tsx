import { formatMessage } from '@openatelier/sdk';
import { useDisplayText, useText } from '@openatelier/ui';
import { useEffect, type ReactNode } from 'react';
import { messages } from '../messages.ts';
import { useUi } from '../ui-store.ts';
import { useWorkbench } from '../workbench-context.ts';
import { kindDisplay } from './link-display.ts';

const WARN = 'warn';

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
          const kind = display(kindDisplay(runtime, event.kind).title);
          showToast(formatMessage(text.existingFellBack, { kind }), WARN);
        }
        if (event.canvasId !== runtime.canvasList.getState().activeCanvasId) {
          hintCanvas(event.canvasId);
        }
      }),
    [runtime, text, display, showToast, hintCanvas],
  );
  useEffect(() => {
    const clearActive = (): void => {
      const { activeCanvasId } = runtime.canvasList.getState();
      if (activeCanvasId !== null) {
        clearCanvasHint(activeCanvasId);
      }
    };
    clearActive();
    return runtime.canvasList.subscribe(clearActive);
  }, [runtime, clearCanvasHint]);
  return null;
}
