import type { CanvasListHandle, CanvasSummary, WorkbenchRuntime } from '@openatelier/client-core';
import { formatMessage, type CanvasId } from '@openatelier/sdk';
import { useText } from '@openatelier/ui';
import { useUi } from '../ui-store.ts';
import { useReportFailure } from '../command-feedback.ts';
import { messages } from '../messages.ts';
import { useWorkbench } from '../workbench-context.ts';

/** 画布面板里填好的名字和图标。 */
export interface CanvasLook {
  readonly name: string;
  readonly icon: string;
}

/** 图标栏改画布列表的几个操作；命令失败时在底部提示，不往外抛。 */
interface CanvasCommands {
  readonly activate: (canvasId: CanvasId) => void;
  readonly create: (look: CanvasLook) => void;
  readonly update: (canvas: CanvasSummary, look: CanvasLook) => void;
  /** `index` 是它在去掉自己之后的列表里的位置。 */
  readonly move: (canvasId: CanvasId, index: number) => void;
}

/** 删除画布：有卡片先确认，删完提示。 */
interface CanvasDeletion {
  readonly cardCountOf: (canvasId: CanvasId) => number;
  readonly requestDelete: (canvas: CanvasSummary) => void;
}

// 没变的那项不发命令，免得白白多一次状态变化
async function applyLook(
  canvasList: CanvasListHandle,
  canvas: CanvasSummary,
  look: CanvasLook,
): Promise<void> {
  if (look.name !== canvas.name) {
    await canvasList.dispatch('renameCanvas', { canvasId: canvas.id, name: look.name });
  }
  if (look.icon !== canvas.icon) {
    await canvasList.dispatch('setCanvasIcon', { canvasId: canvas.id, icon: look.icon });
  }
}

/**
 * 切到一张画布：点图标栏上的画布、按 ⌘1…⌘9（需求 0198）都走它。设置开着时是要回到画布，先关设置（需求 0048）；
 * 已经是当前画布就只关设置。
 */
export async function activateCanvas(runtime: WorkbenchRuntime, canvasId: CanvasId): Promise<void> {
  runtime.settings.close();
  if (runtime.canvasList.getState().activeCanvasId === canvasId) {
    return;
  }
  await runtime.canvasList.dispatch('activateCanvas', { canvasId });
}

/** 切换、新建、改名换图标、调顺序。 */
export function useCanvasCommands(): CanvasCommands {
  const { runtime } = useWorkbench();
  const { canvasList, settings } = runtime;
  const reportFailure = useReportFailure();
  return {
    activate: (canvasId) => {
      activateCanvas(runtime, canvasId).catch(reportFailure);
    },
    // 设置开着时新建画布也是要回到画布（需求 0048）
    create: (look) => {
      settings.close();
      canvasList.dispatch('createCanvas', look).catch(reportFailure);
    },
    update: (canvas, look) => {
      applyLook(canvasList, canvas, look).catch(reportFailure);
    },
    move: (canvasId, index) => {
      const currentIndex = canvasList.getState().canvases.findIndex(({ id }) => id === canvasId);
      if (currentIndex === index) {
        return;
      }
      canvasList.dispatch('moveCanvas', { canvasId, index }).catch(reportFailure);
    },
  };
}

/** 删除画布；删当前画布时切到相邻那张由图标栏模型自己做。 */
export function useCanvasDeletion(): CanvasDeletion {
  const { runtime } = useWorkbench();
  const text = useText(messages);
  const showToast = useUi((state) => state.showToast);
  const askToConfirm = useUi((state) => state.askToConfirm);
  const reportFailure = useReportFailure();
  // 没打开过的画布还没有画布模型，上面也就没有卡
  const cardCountOf = (canvasId: CanvasId): number =>
    runtime.canvas(canvasId)?.getState().cards.length ?? 0;
  const deleteNow = (canvas: CanvasSummary): void => {
    runtime.canvasList.dispatch('deleteCanvas', { canvasId: canvas.id }).then(() => {
      showToast(formatMessage(text.canvasDeleted, { name: canvas.name }));
    }, reportFailure);
  };
  const requestDelete = (canvas: CanvasSummary): void => {
    const cardCount = cardCountOf(canvas.id);
    if (cardCount === 0) {
      deleteNow(canvas);
      return;
    }
    askToConfirm({
      title: formatMessage(text.deleteCanvasTitle, { name: canvas.name }),
      body: formatMessage(text.deleteCanvasBody, { count: cardCount }),
      confirmLabel: text.delete,
      isDanger: true,
      onConfirm: () => deleteNow(canvas),
    });
  };
  return { cardCountOf, requestDelete };
}
