import {
  serviceStatusSchema,
  splitWireName,
  type RpcSpec,
  type ServiceContract,
  type ServiceStatus,
  type TopicSpec,
} from '@openatelier/protocol';
import type {
  MethodImplementation,
  ProvidedService,
  RemoteService,
  ServiceImplementation,
  TopicImplementation,
} from '@openatelier/sdk';
import { Service, type Context } from 'cordis';

/** 登记着的一个服务：契约、实现和现在的可用状态。 */
export interface RegisteredService {
  readonly contract: ServiceContract;
  readonly implementation: ServiceImplementation<ServiceContract>;
  status: ServiceStatus;
}

/** 按线上名找到的一个方法。 */
export interface ResolvedMethod {
  readonly service: RegisteredService;
  readonly spec: RpcSpec;
  readonly implementation: MethodImplementation<RpcSpec>;
}

/** 按线上名找到的一个话题。 */
export interface ResolvedTopic {
  readonly service: RegisteredService;
  readonly spec: TopicSpec;
  readonly implementation: TopicImplementation<TopicSpec>;
}

const INITIAL_STATUS: ServiceStatus = { available: true };

/**
 * 调用方能不能提供这个名字的服务，不能就抛错。由插件服务给（服务名的归属按调用方属于哪个插件认）；
 * `ctx` 是调用 `provide` 的那个上下文。
 */
export type ProvideCheck = (ctx: Context, serviceName: string) => void;

function isSameStatus(left: ServiceStatus, right: ServiceStatus): boolean {
  return left.available === right.available && left.reason === right.reason;
}

// 线上名是 `<服务名>.<名字>`；只认契约自己的键，`toString` 这类原型上的名字找不到
function lookupMember<Spec, Implementation>(
  specs: Readonly<Record<string, Spec>>,
  implementations: Readonly<Record<string, Implementation>>,
  member: string,
): { spec: Spec; implementation: Implementation } | undefined {
  if (!Object.hasOwn(specs, member)) {
    return undefined;
  }
  const spec = specs[member];
  const implementation = implementations[member];
  if (spec === undefined || implementation === undefined) {
    return undefined;
  }
  return { spec, implementation };
}

/**
 * `ctx.remote` 的实现：服务表。`provide` 是调用方 fiber 上的副作用，提供服务的插件停掉时服务自动撤掉。
 * 服务表一变（提供、撤掉、改可用状态）就通知登记的监听者：连接据此关掉不可用服务的订阅，`host.status` 据此推送。
 */
export class RemoteHub extends Service implements RemoteService {
  private readonly services = new Map<string, RegisteredService>();
  private readonly listeners = new Set<(serviceName: string) => void>();
  private readonly checkProvider: ProvideCheck;

  constructor(ctx: Context, checkProvider: ProvideCheck) {
    super(ctx, 'remote');
    this.checkProvider = checkProvider;
  }

  /**
   * @throws 服务名不归调用方（见 {@link ProvideCheck}）、同名的服务已经有人提供时
   */
  provide<Contract extends ServiceContract>(
    contract: Contract,
    implementation: ServiceImplementation<Contract>,
  ): ProvidedService {
    this.checkProvider(this.ctx, contract.name);
    const registered: RegisteredService = { contract, implementation, status: INITIAL_STATUS };
    const disposeEffect = this.ctx.effect(() => {
      if (this.services.has(contract.name)) {
        throw new Error(`服务 ${contract.name} 已经有人提供了`);
      }
      this.services.set(contract.name, registered);
      this.notify(contract.name);
      return () => {
        this.services.delete(contract.name);
        this.notify(contract.name);
      };
    }, `ctx.remote.provide(${contract.name})`);
    return {
      setStatus: (status) => this.setStatus(registered, status),
      dispose: async () => {
        await disposeEffect();
      },
    };
  }

  /** 各服务现在的可用状态，键是服务名。 */
  statuses(): Record<string, ServiceStatus> {
    return Object.fromEntries(
      [...this.services.values()].map((service) => [service.contract.name, service.status]),
    );
  }

  /** 服务表一变就调 `listener`（带变了的服务名）；返回取消函数。 */
  onChange(listener: (serviceName: string) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** 这个服务现在是否可用；没有这个服务（没提供、已撤掉）也算不可用。 */
  isAvailable(serviceName: string): boolean {
    return this.services.get(serviceName)?.status.available === true;
  }

  /** 按线上名找方法；只认契约自己的键，碰不到原型上的名字。 */
  findMethod(wireName: string): ResolvedMethod | undefined {
    const located = this.locate(wireName);
    if (located === undefined) {
      return undefined;
    }
    const { service, member } = located;
    const found = lookupMember(service.contract.methods, service.implementation.methods, member);
    return found === undefined ? undefined : { service, ...found };
  }

  /** 按线上名找话题；只认契约自己的键。 */
  findTopic(wireName: string): ResolvedTopic | undefined {
    const located = this.locate(wireName);
    if (located === undefined) {
      return undefined;
    }
    const { service, member } = located;
    const found = lookupMember(service.contract.topics, service.implementation.topics, member);
    return found === undefined ? undefined : { service, ...found };
  }

  private locate(wireName: string): { service: RegisteredService; member: string } | undefined {
    const parts = splitWireName(wireName);
    if (parts === undefined) {
      return undefined;
    }
    const service = this.services.get(parts.service);
    if (service === undefined) {
      return undefined;
    }
    return { service, member: parts.member };
  }

  private setStatus(registered: RegisteredService, status: ServiceStatus): void {
    const parsed = serviceStatusSchema.parse(status);
    const name = registered.contract.name;
    if (this.services.get(name) !== registered) {
      throw new Error(`服务 ${name} 已经撤掉了，不能再改它的状态`);
    }
    if (isSameStatus(registered.status, parsed)) {
      return;
    }
    registered.status = parsed;
    this.notify(name);
  }

  private notify(serviceName: string): void {
    for (const listener of this.listeners) {
      listener(serviceName);
    }
  }
}
