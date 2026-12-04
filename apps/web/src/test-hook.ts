import type { ModelInstance, WorkbenchRuntime } from '@openatelier/client-core';
import type { CanvasId, TabId } from '@openatelier/sdk';
import type { TestHook, TestStorageHook } from '@openatelier/testkit';
import {
  bumpDatabaseVersion,
  dumpDatabase,
  seedDatabase,
  type StorageFaults,
} from './storage/test-storage.ts';

/** {@link installTestHook} 要用的东西：日志、写失败注入器、数据库名。 */
export interface TestHookSources {
  readonly logs: (type: 'error' | 'warn') => string[];
  readonly faults: StorageFaults;
  readonly databaseName: string;
}

function canvasIdOf(runtime: WorkbenchRuntime, canvasId: string | undefined): CanvasId {
  const { canvases, activeCanvasId } = runtime.canvasList.getState();
  return canvases.find((canvas) => canvas.id === canvasId)?.id ?? activeCanvasId;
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

function storageHookOf(runtime: WorkbenchRuntime, sources: TestHookSources): TestStorageHook {
  const { databaseName, faults } = sources;
  return {
    status: () => runtime.persistence.getStatus(),
    flush: () => runtime.persistence.flush(),
    dump: () => dumpDatabase(databaseName),
    seed: (snapshot) => seedDatabase(databaseName, snapshot),
    failWrites: (kind, count) => faults.failWrites(kind, count),
    bumpVersion: () => bumpDatabaseVersion(databaseName),
  };
}

/** 把测试钩子挂到 `globalThis.openatelierTest` 上。只在开发模式和测试构建里调用。 */
export function installTestHook(runtime: WorkbenchRuntime, sources: TestHookSources): void {
  // 测试按名字调命令：用擦掉具体类型的句柄，输入由命令自己的 schema 在运行时校验
  const canvasList: ModelInstance = runtime.canvasList;
  const hook: TestHook = {
    canvasList: () => runtime.canvasList.getState(),
    canvas: (canvasId) => runtime.canvas(canvasIdOf(runtime, canvasId))?.getState(),
    dispatchCanvasList: (command, input) => canvasList.dispatch(command, input),
    dispatchCanvas: async (command, input, canvasId) => {
      const canvas: ModelInstance | undefined = runtime.canvas(canvasIdOf(runtime, canvasId));
      if (canvas === undefined) {
        throw new Error('画布还没打开');
      }
      return canvas.dispatch(command, input);
    },
    // 跟用户点宫格走同一条路：先建空白卡，再把空白页签换成这种卡片
    createCard: async (cardTypeId, at) => {
      const canvasId = runtime.canvasList.getState().activeCanvasId;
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
      const notice = runtime.persistence.tabNotice(id);
      return { status: content.status, state, isActive: runtime.isTabActive(id), notice };
    },
    dispatchTab: async (tabId, command, input) => {
      const model = readyModelOf(runtime, tabId);
      if (model === undefined) {
        throw new Error(`页签 ${tabId} 没有能用的模型`);
      }
      return model.dispatch(command, input);
    },
    errors: () => sources.logs('error'),
    warnings: () => sources.logs('warn'),
    storage: storageHookOf(runtime, sources),
  };
  globalThis.openatelierTest = hook;
}
