import type { CanvasListHandle, CanvasSummary } from '@openatelier/client-core';
import {
  formatMessage,
  type CanvasId,
  notificationsContract,
  settingsEntryContract,
  closeSettingsIfOpen,
} from '@openatelier/sdk';
import { useText, overlaysContract } from '@openatelier/ui';
import { canvasMessages } from '../canvas/canvas-messages.ts';
import { useCanvasRuntime } from '../canvas/canvas-runtime.ts';
import { useShellService } from '../shell-service.ts';

/** 画布面板里填好的名字和图标。 */
export interface CanvasLook {
  readonly name: string;
  readonly icon: string;
}

/** 画布列表的几个操作；命令失败时在底部提示，不往外抛。 */
interface CanvasCommands {
  readonly activate: (canvasId: CanvasId) => void;
  /** 建好了调 `onCreated`（比如接着打开起名的面板）。 */
  readonly create: (look: CanvasLook, onCreated?: (canvasId: CanvasId) => void) => void;
  readonly update: (canvas: CanvasSummary, look: CanvasLook) => void;
  /** `index` 是它在去掉自己之后的列表里的位置。 */
  readonly move: (canvasId: CanvasId, index: number) => void;
}

/** 删除画布：不弹确认，删完 10 秒内能撤销（需求 0196）。 */
interface CanvasDeletion {
  readonly cardCountOf: (canvasId: CanvasId) => number;
  readonly deleteCanvas: (canvas: CanvasSummary) => void;
}

// 删画布后底部提示里「撤销」能点多久（设计第 10.5 节第 10 条）
const DELETE_UNDO_MS = 10_000;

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

/** 切换、新建、改名换图标、调顺序。 */
export function useCanvasCommands(): CanvasCommands {
  const { canvasList } = useCanvasRuntime();
  const settings = useShellService(settingsEntryContract);
  const { reportFailure } = useShellService(notificationsContract);
  return {
    // 设置开着时点画布、新建画布都是要回到画布（需求 0048）
    activate: (canvasId) => {
      closeSettingsIfOpen(settings);
      if (canvasList.getState().activeCanvasId === canvasId) {
        return;
      }
      canvasList.dispatch('activateCanvas', { canvasId }).catch(reportFailure);
    },
    create: (look, onCreated) => {
      closeSettingsIfOpen(settings);
      canvasList
        .dispatch('createCanvas', look)
        .then(({ canvasId }) => onCreated?.(canvasId), reportFailure);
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

/**
 * 删除画布（需求 0196）：直接删，底部提示「删除了画布「X」和上面 n 张卡 · 撤销」，10 秒内点「撤销」放回原来的位置并切过去。
 * 删当前画布时切到相邻那张由画布列表模型自己做；卡和页签内容由存储那边记着，撤销时一起带回来。撤销期一过让存储那边丢掉
 * 那一份；还没到期但存储那边已经没了（别的页面接管了编辑、重新读过存储），点「撤销」只说撤销不了，不放回一张空画布。
 */
export function useCanvasDeletion(): CanvasDeletion {
  const runtime = useCanvasRuntime();
  const text = useText(canvasMessages);
  const { showActionToast, showToast } = useShellService(overlaysContract);
  const { reportFailure } = useShellService(notificationsContract);
  // 打开着的画布看模型；没打开过的看存储读出来的布局
  const cardCountOf = (canvasId: CanvasId): number =>
    runtime.canvas(canvasId)?.getState().cards.length ??
    runtime.persistence.layoutOf(canvasId).cards.length;
  const deleteCanvas = (canvas: CanvasSummary): void => {
    const { canvasList } = runtime;
    const index = canvasList.getState().canvases.findIndex(({ id }) => id === canvas.id);
    const count = cardCountOf(canvas.id);
    const template = count > 0 ? text.canvasDeletedWithCards : text.canvasDeleted;
    let releaseTimer = 0;
    const undo = (): void => {
      window.clearTimeout(releaseTimer);
      if (!runtime.persistence.canRestoreDeletedCanvas(canvas.id)) {
        showToast(text.canvasUndoUnavailable, 'warn');
        return;
      }
      canvasList.dispatch('restoreCanvas', { canvas, index }).catch(reportFailure);
    };
    canvasList.dispatch('deleteCanvas', { canvasId: canvas.id }).then(() => {
      showActionToast({
        text: formatMessage(template, { name: canvas.name, count }),
        action: { label: text.undo, run: undo },
        durationMs: DELETE_UNDO_MS,
      });
      releaseTimer = window.setTimeout(
        () => runtime.persistence.releaseDeletedCanvas(canvas.id),
        DELETE_UNDO_MS,
      );
    }, reportFailure);
  };
  return { cardCountOf, deleteCanvas };
}
