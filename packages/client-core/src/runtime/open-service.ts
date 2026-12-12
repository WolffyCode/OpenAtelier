import type {
  CardId,
  FocusResult,
  JsonValue,
  OpenLocation,
  OpenRequest,
  OpenResult,
  OpenService,
  TabId,
} from '@openatelier/sdk';
import { Service, type Context } from 'cordis';
import type { ComponentHostCallbacks } from '@openatelier/sdk';
import type { ComponentHost } from './component-host.ts';

/**
 * 打开服务 `ctx.open` 的实现。cordis 调服务方法时 `this.ctx` 是调用方的上下文，所以从它的 fiber 就能认出是哪个组件模型发起的，
 * 组件不用、也不能自报来源：交给建这个模型的一方登记的宿主回调（需求 0264），画布上的页签交给打开路由，设置里的卡交给设置页。
 */
export class OpenRequestService extends Service implements OpenService {
  private readonly componentHost: ComponentHost;

  constructor(ctx: Context, componentHost: ComponentHost) {
    super(ctx, 'open');
    this.componentHost = componentHost;
  }

  request(request: OpenRequest): Promise<OpenResult> {
    // 认不出来源跟打开失败一样走 Promise 失败，调用方只接一处
    try {
      return this.hostNow().open.request(request);
    } catch (error) {
      return Promise.reject(error);
    }
  }

  locate(kind: string, target: JsonValue): OpenLocation[] {
    return this.hostNow().open.locate(kind, target);
  }

  focus(cardId: CardId, tabId: TabId): Promise<FocusResult> {
    try {
      return this.hostNow().open.focus(cardId, tabId);
    } catch (error) {
      return Promise.reject(error);
    }
  }

  /** @throws 调用方不在哪个组件模型里、或者模型还没建好时 */
  private hostNow(): ComponentHostCallbacks {
    const host = this.componentHost.hostOf(this.ctx.fiber);
    if (host === undefined) {
      throw new Error('认不出打开请求是哪个页签发起的：ctx.open 要在页签的模型里、模型建好之后用');
    }
    return host;
  }
}
