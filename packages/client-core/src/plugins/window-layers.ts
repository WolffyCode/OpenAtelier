import { createChangeNotifier } from '@openatelier/sdk';
import type { PluginId } from '@openatelier/protocol';
import type { LayerId } from '@openatelier/sdk';
import { Service, type Context } from 'cordis';

/** 一层上挂着的根：谁挂的、怎么画。 */
export interface LayerOccupant {
  readonly owner: PluginId;
  readonly render: () => unknown;
  /** 第几次挂上：撤了再挂是新的一次，工作台按它换一个新的错误边界。 */
  readonly serial: number;
}

/** 记下此刻的焦点，回把焦点还回去的函数（面板层撤掉时还）。 */
export type CaptureFocus = () => () => void;

/**
 * 内核窗口上的三层（需求 0265，方案第 2.3 节）：画布层、侧边栏层、整窗面板层，每层只收一个。只记谁挂了什么，画由工作台画
 * （每层套错误边界、面板层有人时画布层 `inert`、去掉以后还焦点）。面板层的焦点在 `mount` 被调那一刻记：插件的 `autoFocus` 在提交时就把焦点
 * 挪走了，等到 effect 里再记，记到的已经是面板里的元素。
 */
export class WindowLayers extends Service {
  private readonly occupants = new Map<LayerId, LayerOccupant>();
  private readonly changes = createChangeNotifier();
  private readonly captureFocus: CaptureFocus;
  // 面板撤掉以后要还的焦点：画布层要等工作台重画、去掉 inert 以后才拿得到焦点，所以由工作台提交以后来取
  private pendingFocusReturn: (() => void) | undefined;
  private mountCount = 0;

  /** 建的时候就挂到 `ctx` 上（`ctx.windowLayers`）：加载器按它给系统插件挂 `ctx.layers`。 */
  constructor(ctx: Context, captureFocus: CaptureFocus) {
    super(ctx, 'windowLayers');
    this.captureFocus = captureFocus;
  }

  /**
   * 往一层挂一个根；回撤掉的函数。
   * @throws 这一层已经有人了
   */
  mount(layer: LayerId, owner: PluginId, render: () => unknown): () => void {
    if (this.occupants.has(layer)) {
      throw new Error('这一层已经有人了');
    }
    const restoreFocus = layer === 'panel' ? this.captureFocus() : undefined;
    this.mountCount += 1;
    const occupant: LayerOccupant = { owner, render, serial: this.mountCount };
    this.occupants.set(layer, occupant);
    this.changes.notify();
    return () => {
      if (this.occupants.get(layer) !== occupant) {
        return;
      }
      this.occupants.delete(layer);
      this.pendingFocusReturn = restoreFocus;
      this.changes.notify();
    };
  }

  /** 面板撤掉以后、画布层去掉 `inert` 的那次提交之后调：把焦点还给挂面板之前的元素（只还一次）。 */
  returnFocus(): void {
    const restore = this.pendingFocusReturn;
    this.pendingFocusReturn = undefined;
    restore?.();
  }

  /** 这一层此刻挂着的；没人是 undefined。 */
  occupantOf(layer: LayerId): LayerOccupant | undefined {
    return this.occupants.get(layer);
  }

  /** 哪一层挂上、撤掉了就调；回取消的函数。 */
  subscribe(listener: () => void): () => void {
    return this.changes.subscribe(listener);
  }
}

declare module 'cordis' {
  interface Context {
    windowLayers: WindowLayers;
  }
}
