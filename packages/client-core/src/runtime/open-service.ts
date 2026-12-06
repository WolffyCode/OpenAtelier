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
import type { SettingsPageService } from '../settings/settings-page.ts';
import type { OpenRouter } from './open-router.ts';

/**
 * 打开服务 `ctx.open` 的实现。cordis 调服务方法时 `this.ctx` 是调用方的上下文，
 * 所以从它的 fiber 就能认出是谁发起的，组件不用、也不能自报来源：设置里的卡交给设置页，画布上的页签交给打开路由。
 */
export class OpenRequestService extends Service implements OpenService {
  private readonly router: OpenRouter;
  private readonly settings: SettingsPageService;

  constructor(
    ctx: Context,
    places: { readonly router: OpenRouter; readonly settings: SettingsPageService },
  ) {
    super(ctx, 'open');
    this.router = places.router;
    this.settings = places.settings;
  }

  request(request: OpenRequest): Promise<OpenResult> {
    const { fiber } = this.ctx;
    const settingsCard = this.settings.cardOfFiber(fiber);
    return settingsCard === undefined
      ? this.router.request(fiber, request)
      : this.settings.openNext(settingsCard, request);
  }

  locate(kind: string, target: JsonValue): OpenLocation[] {
    const { fiber } = this.ctx;
    const settingsCard = this.settings.cardOfFiber(fiber);
    return settingsCard === undefined
      ? this.router.locate(fiber, { kind, target })
      : this.settings.locate(settingsCard, { kind, target });
  }

  async focus(cardId: CardId, tabId: TabId): Promise<FocusResult> {
    const { fiber } = this.ctx;
    const settingsCard = this.settings.cardOfFiber(fiber);
    return settingsCard === undefined
      ? this.router.focus(fiber, { cardId, tabId })
      : this.settings.focus(settingsCard, { cardId, tabId });
  }
}
