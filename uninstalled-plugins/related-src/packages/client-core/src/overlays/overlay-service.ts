import type { CommandSpecs, OverlayDefinition, OverlayService } from '@openatelier/sdk';
import { Service, type Context } from 'cordis';
import { fiberChain } from '../fiber-chain.ts';
import { createModelInstance, type ModelInstance } from '../models/model-instance.ts';
import { createChangeNotifier } from '../notifier.ts';
import type { PluginTable } from '../plugins/plugin-table.ts';

/** 开着的弹层：是哪个弹层、它的模型。界面拿它画遮罩、无障碍名和视图。 */
export interface OverlaySession {
  readonly overlay: OverlayDefinition;
  readonly model: ModelInstance;
}

/** 占着「当前弹层」这一格的那次 `open`：模型建好前 `session` 是 `undefined`。 */
interface OpenSlot {
  readonly overlay: OverlayDefinition;
  // 界面按同一个对象判断弹层没变，建好时生成一次
  session: OverlaySession | undefined;
  /** 按 `result` 校验后兑现；不合 schema 时抛错，这时什么都没兑现。 */
  readonly accept: (result: unknown) => void;
  /** 兑现成 `null`。 */
  readonly dismiss: () => void;
}

/**
 * 插件弹层 `ctx.overlays` 的实现（需求 0035）：登记表加「当前弹层」这一格。弹层的模型挂在工作台的上下文上，不在哪张画布下面；
 * 是哪个弹层在交回结果，从调用方的 fiber 认，跟 `ctx.open` 认发起页签一样。cordis 调服务方法时 `this.ctx` 是调用方的上下文。
 */
export class OverlayRegistryService extends Service implements OverlayService {
  private readonly byId = new Map<string, OverlayDefinition>();
  private readonly changes = createChangeNotifier();
  private readonly registrations = createChangeNotifier();
  // 弹层模型挂在这下面：建这个服务的上下文，不是调 open 的那个插件
  private readonly home: Context;
  private slot: OpenSlot | undefined;
  private readonly pluginTable: PluginTable;

  constructor(ctx: Context, pluginTable: PluginTable) {
    super(ctx, 'overlays');
    this.home = ctx;
    this.pluginTable = pluginTable;
  }

  register(overlay: OverlayDefinition): () => Promise<void> {
    return this.ctx.effect(() => {
      if (this.byId.has(overlay.id)) {
        throw new Error(`弹层 ${overlay.id} 已经登记过了`);
      }
      // 弹层的内容也是组件（id 是它模型的类型 id），要在清单的组件里声明
      const forgetComponent = this.pluginTable.note(this.ctx.fiber, 'components', overlay.id);
      const forgetOverlay = this.pluginTable.note(this.ctx.fiber, 'overlays', overlay.id);
      this.byId.set(overlay.id, overlay);
      this.registrations.notify();
      return () => {
        this.byId.delete(overlay.id);
        forgetOverlay();
        forgetComponent();
        this.registrations.notify();
        const { slot } = this;
        if (slot?.overlay === overlay) {
          slot.dismiss();
          this.close(slot);
        }
      };
    }, `ctx.overlays.register(${overlay.id})`);
  }

  async open<Result>(
    overlay: OverlayDefinition<unknown, CommandSpecs, Result>,
    params: unknown,
  ): Promise<Result | null> {
    if (this.byId.get(overlay.id) !== overlay) {
      throw new Error(`弹层 ${overlay.id} 没登记`);
    }
    if (this.slot !== undefined) {
      throw new Error(`已经有弹层 ${this.slot.overlay.id} 开着，同一时间只能开一个`);
    }
    const outcome = Promise.withResolvers<Result | null>();
    // 先同步占住这一格，同一刻连开的第二个马上失败，不等第一个的模型建好
    const slot: OpenSlot = {
      overlay,
      session: undefined,
      accept: (result) => outcome.resolve(overlay.result.parse(result)),
      dismiss: () => outcome.resolve(null),
    };
    this.slot = slot;
    let model: ModelInstance;
    try {
      model = await createModelInstance({
        parent: this.home,
        id: overlay.id,
        definition: overlay.model,
        params,
        prepareContext: (context) => this.pluginTable.adopt(context, overlay.id),
      });
    } catch (error) {
      if (this.slot === slot) {
        this.slot = undefined;
      }
      throw error;
    }
    if (this.slot !== slot) {
      // 建好之前登记已经撤了，这次已经兑现成 null，模型没人要
      this.disposeModel(model);
      return outcome.promise;
    }
    slot.session = { overlay, model };
    this.changes.notify();
    return outcome.promise;
  }

  resolve(result: unknown): void {
    const slot = this.requireCallerSlot('resolve');
    slot.accept(result);
    this.close(slot);
  }

  cancel(): void {
    const slot = this.requireCallerSlot('cancel');
    slot.dismiss();
    this.close(slot);
  }

  /** 所有登记了的弹层。 */
  list(): OverlayDefinition[] {
    return [...this.byId.values()];
  }

  /** 登记、撤掉了弹层就调 `listener`；返回取消订阅的函数。 */
  subscribeRegistrations(listener: () => void): () => void {
    return this.registrations.subscribe(listener);
  }

  /** 开着的弹层；没有、或者模型还在建时是 `undefined`。弹层没变时返回同一个对象。 */
  current(): OverlaySession | undefined {
    return this.slot?.session;
  }

  /** 外壳关掉开着的弹层（Esc、点遮罩），兑现成 `null`；没有开着的弹层时什么都不做。 */
  dismiss(): void {
    const { slot } = this;
    if (slot?.session === undefined) {
      return;
    }
    slot.dismiss();
    this.close(slot);
  }

  /** 开了、关了弹层就调 `listener`；返回取消订阅的函数。 */
  subscribe(listener: () => void): () => void {
    return this.changes.subscribe(listener);
  }

  private requireCallerSlot(method: 'resolve' | 'cancel'): OpenSlot {
    const { slot } = this;
    const modelFiber = slot?.session?.model.context.fiber;
    const isInModel = modelFiber !== undefined && fiberChain(this.ctx.fiber).includes(modelFiber);
    if (slot === undefined || !isInModel) {
      throw new Error(`ctx.overlays.${method} 只能在开着的弹层的模型里调`);
    }
    return slot;
  }

  private close(slot: OpenSlot): void {
    this.slot = undefined;
    if (slot.session !== undefined) {
      this.disposeModel(slot.session.model);
    }
    this.changes.notify();
  }

  private disposeModel(model: ModelInstance): void {
    model
      .dispose()
      .catch((error: unknown) =>
        this.home.logger('overlays').error(`弹层 ${model.type} 的模型没能销毁干净`, error),
      );
  }
}
