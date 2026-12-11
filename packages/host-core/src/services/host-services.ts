import {
  clientIdSchema,
  RemoteError,
  wireName,
  type ClientId,
  type Cursor,
  type HostFrame,
  type PluginId,
  type PluginKind,
  type ServiceContract,
  type ServiceContractDescription,
  type ServiceStatus,
  type TopicSpec,
} from '@openatelier/protocol';
import {
  createCancellation,
  facadeStatusOf,
  isCallerAllowed,
  isServiceDeclared,
  wantedServiceVersion,
  type AllowRules,
  type CallOptions,
  type HostPluginContext,
  type LocalServiceFacade,
  type PluginCaller,
  type ProvidedService,
  type ProvideOptions,
  type RulePlugin,
  type ServiceImplementation,
  type TopicListener,
} from '@openatelier/sdk';
import { boundToFiber } from '@openatelier/sdk/fiber-bound';
import { Service, type Context, type Fiber, type Logger } from 'cordis';
import { callMethod } from '../remote/call-method.ts';
import { invalidInput } from '../remote/errors.ts';
import type { RemoteHub } from '../remote/remote-hub.ts';
import { HostSubscription } from '../remote/subscription.ts';
import { ServiceSlot } from './service-slot.ts';

/** 用服务、提供服务的那个插件：是谁、哪一种、第几代、清单里要什么。 */
export interface ServicePlugin extends RulePlugin {
  readonly generation: number;
}

type PluginServices = HostPluginContext['services'];

// 进程内的调用方报给实现的 id：日志里认得出是哪个插件的后台部分
function clientIdOf(plugin: ServicePlugin): ClientId {
  return clientIdSchema.parse(`plugin:${plugin.id}`);
}

function notDeclared(plugin: ServicePlugin, name: string): Error {
  return new Error(`插件 ${plugin.id} 没有声明要用服务 ${name}：写进清单的 requires.services`);
}

/** 门面核调用方要的那部分：`allow`，加上方法要不要亲手点。契约对象、产物清单里的契约描述都合这个形状。 */
interface CallerRules extends AllowRules {
  readonly methods: Readonly<
    Record<
      string,
      {
        readonly allow?: readonly PluginKind[] | undefined;
        readonly requiresGesture?: true | undefined;
      }
    >
  >;
}

// 后台部分不在任何点击、按键里，满足不了「亲手点」（需求 0254 出入第 8 条）
function gestureRequired(plugin: ServicePlugin, member: string): RemoteError {
  return new RemoteError({
    code: 'PERMISSION_DENIED',
    message: `${member} 要你亲手点，插件的后台部分调不到（插件 ${plugin.id}）`,
  });
}

function forbidden(plugin: ServicePlugin, member: string): RemoteError {
  return new RemoteError({
    code: 'PERMISSION_DENIED',
    message: `${member} 不给 ${plugin.kind} 插件用（插件 ${plugin.id}）`,
  });
}

/**
 * 进程内的一条持久订阅（`LocalServiceFacade.subscribe`）：跟连接上的订阅同一套（`HostSubscription` 校验、编号），帧转成
 * 订阅方的回调。服务不可用时关掉、等它回来带着游标重订，跟页面的连接一样（设计第 5.3 节）。
 */
// 交给内核服务的调用方只有 id 和种类：清单里别的（要的服务、代数）不是给提供方看的
function identityOf(plugin: ServicePlugin): PluginCaller {
  return { id: plugin.id, kind: plugin.kind };
}

class LocalWatch {
  private readonly hub: RemoteHub;
  private readonly parts: {
    readonly service: string;
    readonly topic: string;
    readonly args: unknown;
    readonly listener: TopicListener<TopicSpec>;
    readonly hostEpoch: string;
    readonly logger: Logger;
    readonly caller: PluginCaller;
  };
  private cursor: Cursor | undefined;
  private current: HostSubscription | undefined;
  private isClosed = false;
  private readonly stopWatching: () => void;

  constructor(hub: RemoteHub, parts: LocalWatch['parts']) {
    this.hub = hub;
    this.parts = parts;
    this.stopWatching = hub.onChange((serviceName) => {
      if (serviceName === parts.service) {
        this.follow();
      }
    });
    this.follow();
  }

  close(): void {
    this.isClosed = true;
    this.stopWatching();
    this.current?.end();
    this.current = undefined;
  }

  private follow(): void {
    if (this.isClosed) {
      return;
    }
    const isAvailable = this.hub.isAvailable(this.parts.service);
    if (!isAvailable) {
      this.current?.end();
      this.current = undefined;
      return;
    }
    if (this.current === undefined) {
      this.open();
    }
  }

  private open(): void {
    const { hub, parts } = this;
    const topic = hub.findTopic(parts.topic);
    if (topic === undefined) {
      this.fail(new RemoteError({ code: 'NOT_FOUND', message: `没有话题 ${parts.topic}` }));
      return;
    }
    const args = topic.spec.args.safeParse(parts.args);
    if (!args.success) {
      this.fail(new RemoteError(invalidInput(args.error)));
      return;
    }
    const subscription: HostSubscription = new HostSubscription({
      id: parts.topic,
      topic,
      hostEpoch: parts.hostEpoch,
      logger: parts.logger,
      caller: parts.caller,
      channel: {
        send: (frame) => this.receive(subscription, frame),
        ended: () => {
          if (this.current === subscription) {
            this.current = undefined;
          }
        },
      },
    });
    this.current = subscription;
    subscription.start(args.data, this.cursor).catch((error: unknown) => {
      parts.logger.error('订 %s 出错：%s', parts.topic, String(error));
    });
  }

  private receive(subscription: HostSubscription, frame: HostFrame): void {
    if (this.current !== subscription || this.isClosed) {
      return;
    }
    const { listener } = this.parts;
    if (frame.t === 'sub.open') {
      this.cursor = { epoch: frame.epoch, seq: frame.seq };
      listener.onOpening({
        mode: frame.mode,
        reason: frame.reason,
        data: frame.data,
        cursor: this.cursor,
      });
    } else if (frame.t === 'sub.event') {
      this.cursor = { epoch: frame.epoch, seq: frame.seq };
      listener.onEvent(frame.data, this.cursor);
    } else if (frame.t === 'sub.reset') {
      // 来源换了 epoch：带着游标重订，由提供方决定回整份还是补缺的
      queueMicrotask(() => this.follow());
    } else if (frame.t === 'sub.closed') {
      const isUnavailable = frame.error?.code === 'UNAVAILABLE';
      if (!isUnavailable) {
        this.fail(frame.error === undefined ? undefined : new RemoteError(frame.error));
      }
    }
  }

  private fail(error: RemoteError | undefined): void {
    this.close();
    this.parts.listener.onClosed?.(error);
  }
}

/**
 * host 上的服务中介（需求 0252，设计第 5 节）：按提供方的产物清单建、留、撤门面槽；给每个插件的后台部分挂 `ctx.services`。
 * 使用方经 {@link LocalServiceFacade} 进程内调同一台 host 上的服务（插件的、内核的），入参、出参由服务表按契约校验；
 * `requires`、`allow` 在这里核（0252 出入第 2 条）。
 */
export class HostServices {
  private readonly hub: RemoteHub;
  private readonly hostEpoch: string;
  private readonly logger: Logger;
  private readonly slots = new Map<string, ServiceSlot>();
  // 同一个插件对同一个名字拿到的永远是同一个门面，换了代也一样（设计第 5.2 节）
  private readonly facades = new Map<string, LocalServiceFacade<ServiceContract>>();
  private readonly plugins = new Map<PluginId, ServicePlugin>();

  constructor(hub: RemoteHub, parts: { readonly hostEpoch: string; readonly logger: Logger }) {
    this.hub = hub;
    this.hostEpoch = parts.hostEpoch;
    this.logger = parts.logger;
  }

  /**
   * 登记一个插件提供的服务（注册时，代码不跑）：给每个建门面槽，已经有的（同一个插件换了一代）换上新描述；这一代不再提供的撤掉。
   * 别的插件已经占着的名字不建，记日志（服务名只能是自己名下的，清单 schema 已经守着）。
   */
  register(plugin: ServicePlugin, services: readonly ServiceContractDescription[]): void {
    this.plugins.set(plugin.id, plugin);
    const names = new Set(services.map(({ name }) => name));
    for (const slot of this.slotsOf(plugin.id)) {
      if (!names.has(slot.name)) {
        slot.remove();
        this.slots.delete(slot.name);
      }
    }
    for (const description of services) {
      const existing = this.slots.get(description.name);
      if (existing?.providerId === plugin.id) {
        existing.redescribe(description);
        continue;
      }
      if (existing !== undefined || this.hub.serviceOf(description.name) !== undefined) {
        this.logger.warn('插件 %s 的服务 %s 已经有了，不登记', plugin.id, description.name);
        continue;
      }
      const slot = new ServiceSlot(this.hub, {
        providerId: plugin.id,
        description,
        hostEpoch: this.hostEpoch,
      });
      this.slots.set(description.name, slot);
    }
  }

  /** 撤掉一个插件：它的门面槽从服务表里拿掉。 */
  unregister(id: PluginId): void {
    for (const slot of this.slotsOf(id)) {
      slot.remove();
      this.slots.delete(slot.name);
    }
    this.plugins.delete(id);
  }

  /** 提供方正在起（触发器交给装载器前）。 */
  markStarting(id: PluginId): void {
    this.slotsOf(id).forEach((slot) => slot.markStarting());
  }

  /** 提供方这一次起完了（起好、没起来）：没挂实现的槽回到 `offline`。 */
  markSettled(id: PluginId): void {
    this.slotsOf(id).forEach((slot) => slot.markSettled());
  }

  /** 提供方要换代：门面报 `updating`，直到新一代挂上（设计第 5.3 节）。 */
  markUpdating(id: PluginId): void {
    this.slotsOf(id).forEach((slot) => slot.markUpdating());
  }

  /** 给这个插件后台部分的隔离上下文挂上 `ctx.services`，回挂上的那一个（cordis 的服务在建的时候就挂到传进来的上下文上）。 */
  mount(scope: Context, id: PluginId): PluginServices {
    return new PluginServicesService(scope, this, id);
  }

  /** 门面槽：`provide` 用。 */
  slotOf(name: string): ServiceSlot | undefined {
    return this.slots.get(name);
  }

  /** 登记着的这一代插件。 */
  pluginOf(id: PluginId): ServicePlugin | undefined {
    return this.plugins.get(id);
  }

  /** 这个插件用这个服务的门面；同一个插件同一个名字回同一个对象。 */
  facadeFor(plugin: ServicePlugin, name: string): LocalServiceFacade<ServiceContract> {
    if (!isServiceDeclared(plugin, name)) {
      throw notDeclared(plugin, name);
    }
    const key = `${plugin.id}\n${name}`;
    const cached = this.facades.get(key);
    if (cached !== undefined) {
      return cached;
    }
    const facade = this.createFacade(plugin.id, name);
    this.facades.set(key, facade);
    return facade;
  }

  private slotsOf(id: PluginId): ServiceSlot[] {
    return [...this.slots.values()].filter((slot) => slot.providerId === id);
  }

  // 契约里核调用方的那部分：插件的服务从清单的契约描述来，内核的从挂着的契约来
  private rulesOf(name: string): CallerRules | undefined {
    return this.slots.get(name)?.contract ?? this.hub.serviceOf(name)?.binding?.contract;
  }

  // 每次调用都按这一代的插件核：种类按签名算，换版本、导入以后会变
  private callerOf(id: PluginId): ServicePlugin {
    const plugin = this.plugins.get(id);
    if (plugin === undefined) {
      throw new Error(`插件 ${id} 已经不在了`);
    }
    return plugin;
  }

  private assertAllowed(
    plugin: ServicePlugin,
    name: string,
    member: { readonly kind: 'method' | 'topic'; readonly name: string },
  ): void {
    const rules = this.rulesOf(name);
    const isGestureOnly =
      member.kind === 'method' && rules?.methods[member.name]?.requiresGesture === true;
    if (isGestureOnly) {
      throw gestureRequired(plugin, `${name}.${member.name}`);
    }
    if (rules !== undefined && !isCallerAllowed(rules, member, plugin.kind)) {
      throw forbidden(plugin, `${name}.${member.name}`);
    }
  }

  private statusFor(id: PluginId, name: string): ServiceStatus {
    const plugin = this.plugins.get(id);
    const wanted = plugin === undefined ? undefined : wantedServiceVersion(plugin, name);
    return facadeStatusOf(this.hub.serviceOf(name)?.status, wanted);
  }

  private createFacade(id: PluginId, name: string): LocalServiceFacade<ServiceContract> {
    const { hub } = this;
    const wire = (member: string): string => wireName({ name }, member);
    return {
      call: async (method, input, options?: CallOptions) => {
        const caller = this.callerOf(id);
        this.assertAllowed(caller, name, { kind: 'method', name: method });
        const signal = options?.signal ?? createCancellation().signal;
        const result = await callMethod(hub, {
          method: wire(method),
          input,
          call: { clientId: clientIdOf(caller), signal, caller: identityOf(caller) },
          logger: this.logger,
        });
        if (!result.ok) {
          throw new RemoteError(result.error);
        }
        return result.output;
      },
      subscribe: (topic, args, listener) => {
        const caller = this.callerOf(id);
        this.assertAllowed(caller, name, { kind: 'topic', name: topic });
        const watch = new LocalWatch(hub, {
          service: name,
          topic: wire(topic),
          args,
          listener: listener,
          hostEpoch: this.hostEpoch,
          logger: this.logger,
          caller: identityOf(caller),
        });
        return () => watch.close();
      },
      status: () => this.statusFor(id, name),
      onStatus: (listener) => {
        let last = JSON.stringify(this.statusFor(id, name));
        return hub.onChange((serviceName) => {
          if (serviceName !== name) {
            return;
          }
          const status = this.statusFor(id, name);
          const text = JSON.stringify(status);
          if (text !== last) {
            last = text;
            listener(status);
          }
        });
      },
    };
  }
}

/**
 * 一个插件后台部分的 `ctx.services`（cordis 服务）：方法里的 `this.ctx` 是调用方的上下文，`provide` 挂的实现记在调用方的
 * fiber 上，插件停了自动摘掉。
 */
class PluginServicesService extends Service implements PluginServices {
  private readonly broker: HostServices;
  private readonly pluginId: PluginId;

  constructor(ctx: Context, broker: HostServices, pluginId: PluginId) {
    super(ctx, 'services');
    this.broker = broker;
    this.pluginId = pluginId;
  }

  // 记在哪个 fiber 上的门面：同一个 fiber 对同一个名字拿到同一个对象
  private readonly bound = new WeakMap<Fiber, Map<string, LocalServiceFacade<ServiceContract>>>();

  // 服务按名字在运行时找，契约的类型只有调用方知道：签名照 0238 冻结的 `use<Contract>(name)`，实现回通用的门面
  use<Contract extends ServiceContract>(name: string): LocalServiceFacade<Contract>;
  use(name: string): LocalServiceFacade<ServiceContract> {
    const plugin = this.pluginNow();
    const facade = this.broker.facadeFor(plugin, name);
    const byName =
      this.bound.get(this.ctx.fiber) ?? new Map<string, LocalServiceFacade<ServiceContract>>();
    this.bound.set(this.ctx.fiber, byName);
    const bound = byName.get(name) ?? boundToFiber(this.ctx, facade);
    byName.set(name, bound);
    return bound;
  }

  /**
   * @throws 清单里没声明这个服务、契约版本跟清单写的不一样、已经挂着实现时
   */
  provide<Contract extends ServiceContract>(
    contract: Contract,
    implementation: ServiceImplementation<Contract>,
    options?: ProvideOptions,
  ): ProvidedService {
    const plugin = this.pluginNow();
    const slot = this.broker.slotOf(contract.name);
    if (slot?.providerId !== plugin.id) {
      throw new UndeclaredServiceError(
        contract.name,
        `插件 ${plugin.id} 的清单里没有声明提供服务 ${contract.name}（provides.services）`,
      );
    }
    let attachment: ReturnType<ServiceSlot['attach']>;
    try {
      attachment = slot.attach(contract, implementation, {
        generation: plugin.generation,
        capability: options?.capability,
      });
    } catch (error) {
      throw new UndeclaredServiceError(contract.name, String(error), { cause: error });
    }
    const withdraw = this.ctx.effect(
      () => () => slot.detach(attachment),
      `ctx.services.provide(${contract.name})`,
    );
    return {
      setCapability: (report) => slot.setCapability(attachment, report),
      withdraw: () => {
        withdraw().catch((error: unknown) => this.ctx.logger('services').error(error));
      },
    };
  }

  private pluginNow(): ServicePlugin {
    const plugin = this.broker.pluginOf(this.pluginId);
    if (plugin === undefined) {
      throw new Error(`插件 ${this.pluginId} 已经不在了`);
    }
    return plugin;
  }
}

/** 插件提供了清单里没声明的服务、或契约版本对不上。装载器按它记诊断 `undeclared-service`。 */
export class UndeclaredServiceError extends Error {
  readonly service: string;

  constructor(service: string, message: string, options?: { readonly cause?: unknown }) {
    super(message, options);
    this.name = 'UndeclaredServiceError';
    this.service = service;
  }
}
