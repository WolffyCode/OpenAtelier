import type {
  CardId,
  FocusResult,
  JsonValue,
  OpenLocation,
  OpenRequest,
  OpenResult,
  TabId,
} from '@openatelier/sdk';
import type { Fiber } from 'cordis';
import { fiberChain } from '../fiber-chain.ts';

/**
 * 宿主回调（需求 0264）：建一个组件模型的一方（画布的页签、设置里的卡）交给内核的，组件发出的请求交回给它。现在只有打开，
 * 关自己、改标题这几样等第一个用到的组件再加。
 */
export interface ComponentHostCallbacks {
  /** 组件的 `ctx.open`：画布上交给打开路由，设置里在右边开下一张。 */
  readonly open: {
    request(request: OpenRequest): Promise<OpenResult>;
    locate(kind: string, target: JsonValue): OpenLocation[];
    focus(cardId: CardId, tabId: TabId): Promise<FocusResult>;
  };
}

/**
 * 内核的组件宿主里认宿主的那一半（需求 0264）：组件模型的 fiber → 建它的一方登记的宿主回调。内核按调用方的 fiber 往上找，
 * 交给那一份回调，不认是画布还是设置。
 */
export class ComponentHost {
  private readonly hosts = new WeakMap<Fiber, ComponentHostCallbacks>();

  /** 一个组件模型建好了：它发的请求交给 `callbacks`。 */
  attach(modelFiber: Fiber, callbacks: ComponentHostCallbacks): void {
    this.hosts.set(modelFiber, callbacks);
  }

  /** 这个模型要销毁了：之后它再发请求就认不出来。 */
  detach(modelFiber: Fiber): void {
    this.hosts.delete(modelFiber);
  }

  /** 调用方所在的 fiber 属于哪个组件模型，交回那一份宿主回调；不在任何组件模型里时是 `undefined`。 */
  hostOf(fiber: Fiber): ComponentHostCallbacks | undefined {
    return fiberChain(fiber)
      .map((each) => this.hosts.get(each))
      .find((each) => each !== undefined);
  }
}
