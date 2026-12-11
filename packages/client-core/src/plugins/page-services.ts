import {
  KERNEL_CONTRACTS,
  RemoteError,
  type HostId,
  type PluginId,
  type PluginKind,
  type Risk,
  type RpcSpec,
  type ServiceContract,
  type ServiceStatus,
  type TopicSequence,
  type TopicSpec,
} from '@openatelier/protocol';
import {
  facadeStatusOf,
  isCallerAllowed,
  isServiceDeclared,
  wantedServiceVersion,
  type HostConnections,
  type PagePluginContext,
  type PageServiceFacade,
  type RulePlugin,
} from '@openatelier/sdk';
import { boundToFiber } from '@openatelier/sdk/fiber-bound';
import { Service, type Context, type Fiber } from 'cordis';
import { z } from 'zod';

type PluginServices = PagePluginContext['services'];

const HOST_OFFLINE: ServiceStatus = {
  state: 'offline',
  reason: { 'zh-CN': '这台主机没连上', en: 'This host is not connected' },
};

/**
 * 门面核调用方、找连接要的：契约里的 `allow`、方法的风险和 `requiresGesture`、话题的序号来源。内核的契约对象、插件产物清单里的
 * 契约描述都合这个形状。
 */
interface ContractRules {
  readonly name: string;
  readonly version: string;
  readonly allow?: readonly PluginKind[] | undefined;
  readonly methods: Readonly<
    Record<
      string,
      {
        readonly risk: Risk;
        readonly allow?: readonly PluginKind[] | undefined;
        readonly requiresGesture?: true | undefined;
      }
    >
  >;
  readonly topics: Readonly<Record<string, { readonly sequence: TopicSequence }>>;
}

// 插件服务的契约描述没有 schema：校验在提供方那一侧（设计第 5.2 节），页面这一侧的代理只要线上名和话题的序号来源
function proxyContractOf(rules: ContractRules): ServiceContract {
  const anything = z.unknown();
  const methods: Record<string, RpcSpec> = Object.fromEntries(
    Object.entries(rules.methods).map(([name, method]) => [
      name,
      { input: anything, output: anything, risk: method.risk, describe: name },
    ]),
  );
  const topics: Record<string, TopicSpec> = Object.fromEntries(
    Object.entries(rules.topics).map(([name, topic]) => [
      name,
      {
        args: anything,
        snapshot: anything,
        event: anything,
        sequence: topic.sequence,
        describe: name,
      },
    ]),
  );
  return { name: rules.name, version: rules.version, methods, topics };
}

function refused(message: string): RemoteError {
  return new RemoteError({ code: 'PERMISSION_DENIED', message });
}

/** 页面门面要的外面几样。 */
export interface PageServicesParts {
  /** 到各台 host 的连接（`ctx.hosts`）；还没装上时没有。 */
  readonly hosts: () => HostConnections | undefined;
  /** 此刻是不是在用户亲手的一次点击、按键里（入口给的 `isUserGesture`）。 */
  readonly isUserGesture: () => boolean;
  /** 现在登记着的这个插件：是谁、哪一种、清单里要什么。不在了回 undefined。 */
  readonly pluginOf: (id: PluginId) => RulePlugin | undefined;
}

/**
 * 页面上的服务中介（需求 0252，设计第 5.2、5.4 节）：给插件的前端部分挂 `ctx.services`，`use` 回 {@link PageServiceFacade}。
 * 门面按 `hostId` 找连接、经页面的代理发，`requires`、`allow`、`requiresGesture` 在这里核（0252 出入第 2 条）；契约描述从那台
 * host 的注册表里提供方那一条来，内核的从 protocol 的 {@link KERNEL_CONTRACTS} 来。状态按连接和那台 host 报的服务状态算。
 */
export class PageServices {
  private readonly parts: PageServicesParts;
  // 同一个插件对同一个名字拿到的永远是同一个门面，换了代也一样（设计第 5.2 节）
  private readonly facades = new Map<string, PageServiceFacade<ServiceContract>>();

  constructor(parts: PageServicesParts) {
    this.parts = parts;
  }

  /** 给这个插件前端部分的隔离上下文挂上 `ctx.services`，回挂上的那一个（cordis 的服务在建的时候就挂到传进来的上下文上）。 */
  mount(scope: Context, id: PluginId): PluginServices {
    return new PluginServicesService(scope, this, id);
  }

  /**
   * 这个插件用这个服务的门面。
   * @throws 名字不在它的 `requires.services` 里、也不是自己名下的时
   */
  facadeFor(id: PluginId, name: string): PageServiceFacade<ServiceContract> {
    const plugin = this.pluginNow(id);
    if (!isServiceDeclared(plugin, name)) {
      throw new Error(`插件 ${id} 没有声明要用服务 ${name}：写进清单的 requires.services`);
    }
    const key = `${id}\n${name}`;
    const cached = this.facades.get(key);
    if (cached !== undefined) {
      return cached;
    }
    const facade = this.createFacade(id, name);
    this.facades.set(key, facade);
    return facade;
  }

  private pluginNow(id: PluginId): RulePlugin {
    const plugin = this.parts.pluginOf(id);
    if (plugin === undefined) {
      throw new Error(`插件 ${id} 已经不在了`);
    }
    return plugin;
  }

  private rulesOf(hostId: HostId, name: string): ContractRules | undefined {
    const kernel = KERNEL_CONTRACTS.get(name);
    if (kernel !== undefined) {
      return kernel;
    }
    const entries = this.parts.hosts()?.get(hostId)?.plugins ?? [];
    for (const entry of entries) {
      const provided = entry.page.registrations.services.find((service) => service.name === name);
      if (provided !== undefined) {
        return provided.contract;
      }
    }
    return undefined;
  }

  // 跟 host 收到没有的服务回的一样：那台 host 的注册表报上来了、里面没人提供是 NOT_FOUND；还没连上过、不知道有没有是 UNAVAILABLE
  private missingService(hostId: HostId, name: string): RemoteError {
    const isRegistryKnown = (this.parts.hosts()?.get(hostId)?.plugins ?? null) !== null;
    return new RemoteError({
      code: isRegistryKnown ? 'NOT_FOUND' : 'UNAVAILABLE',
      message: `主机 ${hostId} 上没有服务 ${name}`,
    });
  }

  private statusOf(id: PluginId, hostId: HostId, name: string): ServiceStatus {
    const host = this.parts.hosts()?.get(hostId);
    if (host?.state !== 'online') {
      return HOST_OFFLINE;
    }
    const plugin = this.parts.pluginOf(id);
    const wanted = plugin === undefined ? undefined : wantedServiceVersion(plugin, name);
    return facadeStatusOf(host.services[name], wanted);
  }

  // 每次调用都按这一代的插件核：种类按签名算，换版本、导入以后会变
  private checkedRules(
    id: PluginId,
    target: { readonly hostId: HostId; readonly name: string },
    member: { readonly kind: 'method' | 'topic'; readonly name: string },
  ): ContractRules {
    const plugin = this.pluginNow(id);
    const { hostId, name } = target;
    const rules = this.rulesOf(hostId, name);
    if (rules === undefined) {
      throw this.missingService(hostId, name);
    }
    if (!isCallerAllowed(rules, member, plugin.kind)) {
      throw refused(`${name}.${member.name} 不给 ${plugin.kind} 插件用（插件 ${id}）`);
    }
    const needsGesture =
      member.kind === 'method' && rules.methods[member.name]?.requiresGesture === true;
    if (needsGesture && !this.parts.isUserGesture()) {
      throw refused(`${name}.${member.name} 要在你亲手点的时候才能调`);
    }
    return rules;
  }

  private connections(): HostConnections {
    const hosts = this.parts.hosts();
    if (hosts === undefined) {
      throw new RemoteError({ code: 'UNAVAILABLE', message: '还没有连上任何主机' });
    }
    return hosts;
  }

  private createFacade(id: PluginId, name: string): PageServiceFacade<ServiceContract> {
    const rulesFor = (
      hostId: HostId,
      member: { readonly kind: 'method' | 'topic'; readonly name: string },
    ): ContractRules => this.checkedRules(id, { hostId, name }, member);
    return {
      call: async (method, input, options) => {
        const rules = rulesFor(input.hostId, { kind: 'method', name: method });
        const proxy = this.connections().proxy(proxyContractOf(rules));
        return proxy.call(method, input, options);
      },
      subscribe: (topic, args, listener) => {
        const rules = rulesFor(args.hostId, { kind: 'topic', name: topic });
        const proxy = this.connections().proxy(proxyContractOf(rules));
        const handle = proxy.watch(topic, args, listener);
        return () => handle.close();
      },
      status: (hostId) => this.statusOf(id, hostId, name),
      onStatus: (listener) => {
        const hosts = this.connections();
        const last = new Map<HostId, string>();
        return hosts.subscribe(() => {
          for (const info of hosts.list()) {
            if (info.hostId === null) {
              continue;
            }
            const status = this.statusOf(id, info.hostId, name);
            const text = JSON.stringify(status);
            if (last.get(info.hostId) !== text) {
              last.set(info.hostId, text);
              listener(info.hostId, status);
            }
          }
        });
      },
    };
  }
}

/** 一个插件前端部分的 `ctx.services`（cordis 服务）。 */
class PluginServicesService extends Service implements PluginServices {
  private readonly broker: PageServices;
  private readonly pluginId: PluginId;

  constructor(ctx: Context, broker: PageServices, pluginId: PluginId) {
    super(ctx, 'services');
    this.broker = broker;
    this.pluginId = pluginId;
  }

  // 记在哪个 fiber 上的门面：同一个 fiber 对同一个名字拿到同一个对象
  private readonly bound = new WeakMap<Fiber, Map<string, PageServiceFacade<ServiceContract>>>();

  // 服务按名字在运行时找，契约的类型只有调用方知道：签名照 0238 冻结的 `use<Contract>(name)`，实现回通用的门面
  use<Contract extends ServiceContract>(name: string): PageServiceFacade<Contract>;
  use(name: string): PageServiceFacade<ServiceContract> {
    const facade = this.broker.facadeFor(this.pluginId, name);
    const byName =
      this.bound.get(this.ctx.fiber) ?? new Map<string, PageServiceFacade<ServiceContract>>();
    this.bound.set(this.ctx.fiber, byName);
    const bound = byName.get(name) ?? boundToFiber(this.ctx, facade);
    byName.set(name, bound);
    return bound;
  }
}
