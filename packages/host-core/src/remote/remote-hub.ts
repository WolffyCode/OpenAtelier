import { isDeepStrictEqual } from 'node:util';
import {
  isServiceOnline,
  serviceStatusSchema,
  splitWireName,
  type RpcSpec,
  type ServiceContract,
  type ServiceStatus,
  type TopicSpec,
} from '@openatelier/protocol';
import type {
  MethodImplementation,
  ServiceImplementation,
  TopicImplementation,
} from '@openatelier/sdk';

/** 一个服务现在挂着的实现：契约（带 schema）和实现。插件服务的门面槽没人挂时没有。 */
export interface ServiceBinding {
  readonly contract: ServiceContract;
  readonly implementation: ServiceImplementation<ServiceContract>;
}

/** 服务表里的一项：服务名、现在的实现、可用状态。 */
export interface RegisteredService {
  readonly name: string;
  binding: ServiceBinding | undefined;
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

/** 内核提供了一个服务以后拿到的句柄：改可用状态、撤掉。 */
export interface KernelProvidedService {
  /**
   * 改这个服务的可用状态。不可用时调用回 `UNAVAILABLE`、订阅被关掉；变化经 `openatelier.shell/host` 的 `status` 话题推给所有客户端。
   * 服务常驻：不可用时不撤掉，恢复后客户端自己重订。
   */
  setStatus(status: ServiceStatus): void;
  dispose(): void;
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
 * host 的服务表（需求 0252 改）：内核的服务（`host`、`fs`、`config`、`state`、`plugins`、`app-update`，测试入口的服务）
 * 直接 `provide`；插件的服务只经门面槽（`ServiceSlot`）挂进来，槽在注册时就在、常驻，没人挂实现时报不可用。连接、
 * `host.status`、进程内的门面都从这里找服务。不挂在 ctx 上：插件拿不到它。
 * 服务表一变（加、撤、换实现、改可用状态）就通知登记的监听者：连接据此关掉不可用服务的订阅，`host.status` 据此推送。
 */
export class RemoteHub {
  private readonly services = new Map<string, RegisteredService>();
  private readonly listeners = new Set<(serviceName: string) => void>();

  /**
   * 内核提供一个服务，刚提供时在线、版本是契约的。
   * @throws 同名的服务已经有了时
   */
  provide<Contract extends ServiceContract>(
    contract: Contract,
    implementation: ServiceImplementation<Contract>,
  ): KernelProvidedService {
    const registered = this.add({
      name: contract.name,
      binding: { contract, implementation },
      status: { state: 'online', version: contract.version },
    });
    return {
      setStatus: (status) => this.update(registered, { status }),
      dispose: () => this.remove(registered),
    };
  }

  /**
   * 登记一项（门面槽用）；之后经 {@link RemoteHub.update} 换实现、改状态，{@link RemoteHub.remove} 撤掉。
   * @throws 同名的服务已经有了时
   */
  add(service: RegisteredService): RegisteredService {
    if (this.services.has(service.name)) {
      throw new Error(`服务 ${service.name} 已经有了`);
    }
    this.services.set(service.name, service);
    this.notify(service.name);
    return service;
  }

  /**
   * 换这一项的实现、状态；没变就不通知。
   * @throws 这一项已经撤掉了时
   */
  update(
    registered: RegisteredService,
    changes: { readonly binding?: ServiceBinding | undefined; readonly status?: ServiceStatus },
  ): void {
    const { name } = registered;
    if (this.services.get(name) !== registered) {
      throw new Error(`服务 ${name} 已经撤掉了，不能再改它`);
    }
    const status =
      changes.status === undefined ? registered.status : serviceStatusSchema.parse(changes.status);
    const binding = 'binding' in changes ? changes.binding : registered.binding;
    const isUnchanged =
      binding === registered.binding && isDeepStrictEqual(status, registered.status);
    if (isUnchanged) {
      return;
    }
    registered.binding = binding;
    registered.status = status;
    this.notify(name);
  }

  /** 撤掉这一项；已经撤掉的不算错。 */
  remove(registered: RegisteredService): void {
    if (this.services.get(registered.name) !== registered) {
      return;
    }
    this.services.delete(registered.name);
    this.notify(registered.name);
  }

  /** 各服务现在的可用状态，键是服务名。 */
  statuses(): Record<string, ServiceStatus> {
    return Object.fromEntries(
      [...this.services.values()].map((service) => [service.name, service.status]),
    );
  }

  /** 服务表一变就调 `listener`（带变了的服务名）；返回取消函数。 */
  onChange(listener: (serviceName: string) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** 按服务名找；没有这一项回 undefined。 */
  serviceOf(serviceName: string): RegisteredService | undefined {
    return this.services.get(serviceName);
  }

  /** 这个服务现在是否可用；没有这个服务（没提供、已撤掉）也算不可用。 */
  isAvailable(serviceName: string): boolean {
    return isServiceOnline(this.services.get(serviceName)?.status);
  }

  /** 按线上名找这个成员所在的服务；线上名拆不开、没有这个服务回 undefined。 */
  serviceOfMember(wireName: string): RegisteredService | undefined {
    const parts = splitWireName(wireName);
    return parts === undefined ? undefined : this.services.get(parts.service);
  }

  /** 按线上名找方法；服务没挂实现时找不到。只认契约自己的键，碰不到原型上的名字。 */
  findMethod(wireName: string): ResolvedMethod | undefined {
    const located = this.locate(wireName);
    if (located === undefined) {
      return undefined;
    }
    const { service, binding, member } = located;
    const found = lookupMember(binding.contract.methods, binding.implementation.methods, member);
    return found === undefined ? undefined : { service, ...found };
  }

  /** 按线上名找话题；只认契约自己的键。 */
  findTopic(wireName: string): ResolvedTopic | undefined {
    const located = this.locate(wireName);
    if (located === undefined) {
      return undefined;
    }
    const { service, binding, member } = located;
    const found = lookupMember(binding.contract.topics, binding.implementation.topics, member);
    return found === undefined ? undefined : { service, ...found };
  }

  private locate(
    wireName: string,
  ): { service: RegisteredService; binding: ServiceBinding; member: string } | undefined {
    const parts = splitWireName(wireName);
    if (parts === undefined) {
      return undefined;
    }
    const service = this.services.get(parts.service);
    if (service?.binding === undefined) {
      return undefined;
    }
    return { service, binding: service.binding, member: parts.member };
  }

  private notify(serviceName: string): void {
    for (const listener of this.listeners) {
      listener(serviceName);
    }
  }
}
