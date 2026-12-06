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
import type { OpenRouter } from './open-router.ts';

/**
 * 打开服务 `ctx.open` 的实现。cordis 调服务方法时 `this.ctx` 是调用方的上下文，
 * 所以从它的 fiber 就能认出是哪个页签发起的，组件不用、也不能自报来源。
 */
export class OpenRequestService extends Service implements OpenService {
  private readonly router: OpenRouter;

  constructor(ctx: Context, router: OpenRouter) {
    super(ctx, 'open');
    this.router = router;
  }

  request(request: OpenRequest): Promise<OpenResult> {
    return this.router.request(this.ctx.fiber, request);
  }

  locate(kind: string, target: JsonValue): OpenLocation[] {
    return this.router.locate(this.ctx.fiber, { kind, target });
  }

  focus(cardId: CardId, tabId: TabId): Promise<FocusResult> {
    return this.router.focus(this.ctx.fiber, { cardId, tabId });
  }
}
