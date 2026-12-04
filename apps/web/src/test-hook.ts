import type { ModelInstance, WorkbenchRuntime } from '@openatelier/client-core';
import type { CanvasId, TabId } from '@openatelier/sdk';
import type { TestHook } from '@openatelier/testkit';

// 没给 id、或者给的 id 不在列表里，就用当前画布；一张画布都没有时是 null
function canvasIdOf(runtime: WorkbenchRuntime, canvasId: string | undefined): CanvasId | null {
  const { canvases, activeCanvasId } = runtime.canvasList.getState();
  return canvases.find((canvas) => canvas.id === canvasId)?.id ?? activeCanvasId;
}

function openCanvasOf(runtime: WorkbenchRuntime, canvasId: string | undefined) {
  const id = canvasIdOf(runtime, canvasId);
  return id === null ? undefined : runtime.canvas(id);
}

function tabIdOf(runtime: WorkbenchRuntime, tabId: string): TabId | undefined {
  for (const canvas of runtime.canvasList.getState().canvases) {
    const tabs =
      runtime
        .canvas(canvas.id)
        ?.getState()
        .cards.flatMap((card) => card.tabs) ?? [];
    const tab = tabs.find((each) => each.id === tabId);
    if (tab !== undefined) {
      return tab.id;
    }
  }
  return undefined;
}

function readyModelOf(runtime: WorkbenchRuntime, tabId: string): ModelInstance | undefined {
  const id = tabIdOf(runtime, tabId);
  const content = id === undefined ? undefined : runtime.tabContent(id);
  return content?.status === 'ready' ? content.model : undefined;
}

/** 把测试钩子挂到 `globalThis.openatelierTest` 上。只在开发模式和测试构建里调用。 */
export function installTestHook(runtime: WorkbenchRuntime, errors: () => string[]): void {
  // 测试按名字调命令：用擦掉具体类型的句柄，输入由命令自己的 schema 在运行时校验
  const canvasList: ModelInstance = runtime.canvasList;
  const hook: TestHook = {
    canvasList: () => runtime.canvasList.getState(),
    canvas: (canvasId) => openCanvasOf(runtime, canvasId)?.getState(),
    dispatchCanvasList: (command, input) => canvasList.dispatch(command, input),
    dispatchCanvas: async (command, input, canvasId) => {
      const canvas: ModelInstance | undefined = openCanvasOf(runtime, canvasId);
      if (canvas === undefined) {
        throw new Error('画布还没打开');
      }
      return canvas.dispatch(command, input);
    },
    // 跟用户点宫格走同一条路：先建空白卡，再把空白页签换成这种卡片
    createCard: async (cardTypeId, at) => {
      const canvasId = runtime.canvasList.getState().activeCanvasId;
      if (canvasId === null) {
        throw new Error('一张画布都没有，卡片没地方放');
      }
      const viewCol = runtime.canvas(canvasId)?.getState().scrollCol ?? 0;
      const created = await runtime.createBlankCard({ canvasId, at, viewCol });
      await runtime.fillBlankTab({ canvasId, tabId: created.tabId, cardTypeId });
      return created;
    },
    tab: (tabId) => {
      const id = tabIdOf(runtime, tabId);
      const content = id === undefined ? undefined : runtime.tabContent(id);
      if (id === undefined || content === undefined) {
        return undefined;
      }
      const state = content.status === 'ready' ? content.model.getState() : undefined;
      return { status: content.status, state, isActive: runtime.isTabActive(id) };
    },
    dispatchTab: async (tabId, command, input) => {
      const model = readyModelOf(runtime, tabId);
      if (model === undefined) {
        throw new Error(`页签 ${tabId} 没有能用的模型`);
      }
      return model.dispatch(command, input);
    },
    errors,
  };
  globalThis.openatelierTest = hook;
}
