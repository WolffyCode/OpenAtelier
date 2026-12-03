import type { CanvasListState, CanvasState } from '@openatelier/client-core';
import type { CardId, TabId } from '@openatelier/sdk';

/** 页签内容的样子：状态、模型状态、是不是活动的。 */
export interface TestTabSnapshot {
  readonly status: 'loading' | 'ready' | 'failed' | 'missing-component';
  readonly state: unknown;
  readonly isActive: boolean;
}

/**
 * 测试钩子：只在开发模式和测试构建里挂在页面的 `globalThis.openatelierTest` 上，端到端测试经它
 * 直接调模型命令、读模型状态，再从界面核对结果。正式构建里没有它。
 */
export interface TestHook {
  /** 图标栏模型的状态。 */
  canvasList(): CanvasListState;
  /** 某张画布（默认当前画布）的模型状态；没打开时是 `undefined`。 */
  canvas(canvasId?: string): CanvasState | undefined;
  /** 按名字调图标栏模型的命令；输入由命令的 schema 校验。 */
  dispatchCanvasList(command: string, input: unknown): Promise<unknown>;
  /** 按名字调某张画布（默认当前画布）的模型命令。 */
  dispatchCanvas(command: string, input: unknown, canvasId?: string): Promise<unknown>;
  /** 用卡片类型在当前画布上新建一张卡。 */
  createCard(
    cardTypeId: string,
    at?: { col: number; row: number },
  ): Promise<{ cardId: CardId; tabId: TabId }>;
  /** 页签的内容；页签不在任何已打开的画布上时是 `undefined`。 */
  tab(tabId: string): TestTabSnapshot | undefined;
  /** 按名字调页签模型的命令。 */
  dispatchTab(tabId: string, command: string, input: unknown): Promise<unknown>;
  /** 工作台日志里的错误。 */
  errors(): string[];
}

declare global {
  // 页面和端到端测试都经 globalThis 找它；测试代码没有 DOM 的类型，不能写 window
  var openatelierTest: TestHook | undefined;
}
