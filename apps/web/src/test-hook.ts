import {
  jumpFeaturesOf,
  type JumpFeatureState,
  type ModelInstance,
  type WorkbenchRuntime,
} from '@openatelier/client-core';
import type { CanvasId, FilePicker, HostConnections, TabId } from '@openatelier/sdk';
import type { TestHook, TestOverlaysHook, TestStorageHook } from '@openatelier/testkit';
import { pageSharedModules } from './page-shared-modules.ts';
import {
  bumpDatabaseVersion,
  dumpDatabase,
  seedDatabase,
  type StorageFaults,
} from './storage/test-storage.ts';

/** {@link installTestHook} 要用的东西：日志、写失败注入器、数据库名、到各台 host 的连接、文件选择器。 */
export interface TestHookSources {
  readonly logs: (type: 'error' | 'warn') => string[];
  readonly faults: StorageFaults;
  readonly databaseName: string;
  readonly hosts: HostConnections;
  readonly filePicker: FilePicker;
}

// 没给 id、或者给的 id 不在列表里，就用当前画布；一张画布都没有时是 null
function canvasIdOf(runtime: WorkbenchRuntime, canvasId: string | undefined): CanvasId | null {
  const { canvases, activeCanvasId } = runtime.canvasList.getState();
  return canvases.find((canvas) => canvas.id === canvasId)?.id ?? activeCanvasId;
}

function openCanvasOf(runtime: WorkbenchRuntime, canvasId: string | undefined) {
  const id = canvasIdOf(runtime, canvasId);
  return id === null ? undefined : runtime.canvas(id);
}

function jumpFeaturesIn(
  runtime: WorkbenchRuntime,
  canvasId: string | undefined,
): JumpFeatureState[] | undefined {
  const state = openCanvasOf(runtime, canvasId)?.getState();
  if (state === undefined) {
    return undefined;
  }
  return jumpFeaturesOf(state, (componentId) => runtime.components.get(componentId)?.opens);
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

function overlaysHookOf(runtime: WorkbenchRuntime): TestOverlaysHook {
  return {
    current: () => {
      const session = runtime.overlays.current();
      return session === undefined
        ? undefined
        : { id: session.overlay.id, state: session.model.getState() };
    },
    dispatch: async (command, input) => {
      const session = runtime.overlays.current();
      if (session === undefined) {
        throw new Error('没有开着的弹层');
      }
      return session.model.dispatch(command, input);
    },
  };
}

function requireActiveCanvasId(runtime: WorkbenchRuntime): CanvasId {
  const canvasId = runtime.canvasList.getState().activeCanvasId;
  if (canvasId === null) {
    throw new Error('一张画布都没有');
  }
  return canvasId;
}

/** 把测试钩子挂到 `globalThis.openatelierTest` 上。只在开发模式和测试构建里调用。 */
export function installTestHook(runtime: WorkbenchRuntime, sources: TestHookSources): void {
  // 测试按名字调命令：用擦掉具体类型的句柄，输入由命令自己的 schema 在运行时校验
  const canvasList: ModelInstance = runtime.canvasList;
  const hook: TestHook = {
    canvasList: () => runtime.canvasList.getState(),
    canvas: (canvasId) => openCanvasOf(runtime, canvasId)?.getState(),
    jumpFeatures: (canvasId) => jumpFeaturesIn(runtime, canvasId),
    dispatchCanvasList: (command, input) => canvasList.dispatch(command, input),
    dispatchCanvas: async (command, input, canvasId) => {
      const canvas: ModelInstance | undefined = openCanvasOf(runtime, canvasId);
      if (canvas === undefined) {
        throw new Error('画布还没打开');
      }
      return canvas.dispatch(command, input);
    },
    // 跟用户点宫格走同一条路：先建空白卡，再把空白页签换成这种卡片；等内容的模型建好（插件要先起的等它起好）再回，
    // 测试拿到页签就能往里发命令
    createCard: async (cardTypeId, at) => {
      const canvasId = requireActiveCanvasId(runtime);
      const created = await runtime.createBlankCard({ canvasId, at });
      await runtime.fillBlankTab({ canvasId, tabId: created.tabId, cardTypeId });
      await runtime.whenTabReady(created.tabId);
      return created;
    },
    canvasView: () => runtime.canvasView(requireActiveCanvasId(runtime)),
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
    hosts: {
      add: (endpoint) => {
        sources.hosts.add(endpoint);
      },
      list: () => sources.hosts.list(),
    },
    overlays: overlaysHookOf(runtime),
    filePicker: sources.filePicker,
    sharedModules: pageSharedModules,
  };
  globalThis.openatelierTest = hook;
}
