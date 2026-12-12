/** 内核窗口上的三层（需求 0265）：画布层、侧边栏层、整窗面板层。弹层、警示层归内核自己，不开口子。 */
export const LAYER_IDS = ['canvas', 'sidebar', 'panel'] as const;

/** 内核窗口上的一层，见 {@link LAYER_IDS}。 */
export type LayerId = (typeof LAYER_IDS)[number];

/**
 * 界面系统插件往内核窗口上挂根（`ctx.layers`，需求 0265），只给系统插件，别的插件调抛「没有这项权限」。插件不自己
 * `createRoot`：交回的元素由内核挂在自己的树上，跟着内核的语言、外观、快捷键作用域走，每层套着内核的错误边界。
 */
export interface LayerMount {
  /**
   * 往这一层挂一个根：`render` 交回要画的 React 元素，在内核的树里调。回撤掉的函数；插件停了也跟着撤。
   * @throws 这一层已经有人了、调的不是系统插件时
   */
  mount(layer: LayerId, render: () => unknown): () => void;
  /**
   * 画布画出了第一帧（需求 0265）：内核只认这个窗口里担画布的那个插件这一代报的第一次，别的不理。
   * @throws 调的不是系统插件时
   */
  reportFirstFrame(): void;
}

declare module 'cordis' {
  interface Context {
    layers: LayerMount;
  }
}
