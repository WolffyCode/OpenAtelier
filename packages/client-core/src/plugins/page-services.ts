import {
  KERNEL_CONTRACTS,
  pluginIdOfService,
  RemoteError,
  shellClientAppUpdateRules,
  shellClientConfigRules,
  shellComponentsRules,
  shellShortcutsRules,
  type HostId,
  type PluginId,
  type RpcSpec,
  type ServiceContract,
  type ServiceContractRules,
  type ServiceStatus,
  type TopicSpec,
  type UiRole,
} from '@openatelier/protocol';
import {
  facadeStatusOf,
  isCallerAllowed,
  isServiceDeclared,
  wantedServiceVersion,
  type ComponentMountInput,
  type ComponentRelease,
  type ConfigScope,
  type ConfigStore,
  type HostConnections,
  type MountedComponent,
  type PageContract,
  type PageFacade,
  type PagePluginContext,
  type PageServiceFacade,
  type RulePlugin,
  type ScopedConfigStore,
  type ShellCommand,
} from '@openatelier/sdk';
import { boundToFiber, effectOnFiber, type EffectNames } from '@openatelier/sdk/fiber-bound';
import { Service, type Context, type Fiber } from 'cordis';
import { z } from 'zod';
import { requireGestureIfAsked } from './gesture-rule.ts';
import type { ShellServices } from './shell-services.ts';

type PluginServices = PagePluginContext['services'];

const HOST_OFFLINE: ServiceStatus = {
  state: 'offline',
  reason: { 'zh-CN': '这台主机没连上', en: 'This host is not connected' },
};

// 插件服务的契约描述没有 schema：校验在提供方那一侧（设计第 5.2 节），页面这一侧的代理只要线上名和话题的序号来源
function proxyContractOf(rules: ServiceContractRules): ServiceContract {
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

/** 中介核规矩要的那个插件：规矩看的身份和要用的服务，加上这一代的版本和代数（内核服务按调用方建实现时按它认换代，需求 0284）。 */
export interface PagePlugin extends RulePlugin {
  readonly version: string;
  readonly generation: number;
}

/** 页面门面要的外面几样。 */
export interface PageServicesParts {
  /** 到各台 host 的连接（`ctx.hosts`）；还没装上时没有。 */
  readonly hosts: () => HostConnections | undefined;
  /** 此刻是不是在用户亲手的一次点击、按键里（入口给的 `isUserGesture`）。 */
  readonly isUserGesture: () => boolean;
  /** 现在登记着的这个插件：是谁、哪一种、清单里要什么。不在了回 undefined。 */
  readonly pluginOf: (id: PluginId) => PagePlugin | undefined;
  /** 内核页面侧服务的提供方表（需求 0264）；工作台还没起来时没有。 */
  readonly shell: () => ShellServices | undefined;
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
  private readonly pageFacades = new Map<string, PageFacade<object>>();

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

  /**
   * 这个插件用一个页面侧服务的门面（需求 0264）：调用方（id 和种类，需求 0284）每次调用时按这一代的插件取。
   * @throws 名字不在它的 `requires.services` 里、工作台还没起来时
   */
  pageFacadeFor<Api extends object>(id: PluginId, contract: PageContract<Api>): PageFacade<Api>;
  pageFacadeFor(id: PluginId, contract: PageContract<object>): PageFacade<object> {
    if (!isServiceDeclared(this.pluginNow(id), contract.name)) {
      throw new Error(`插件 ${id} 没有声明要用服务 ${contract.name}：写进清单的 requires.services`);
    }
    const shell = this.parts.shell();
    if (shell === undefined) {
      throw new RemoteError({ code: 'UNAVAILABLE', message: '工作台还没起来，没有页面侧的服务' });
    }
    const key = `${id}\n${contract.name}`;
    const cached = this.pageFacades.get(key);
    if (cached !== undefined) {
      return cached;
    }
    const facade = shell.facade(contract, () => {
      const { kind, version, generation } = this.pluginNow(id);
      return { id, kind, version, generation };
    });
    this.pageFacades.set(key, facade);
    return facade;
  }

  /**
   * 系统插件在页面侧提供的这个服务的规则（需求 0265）：本机 host 注册表里提供方清单 `side: page` 的那一条，配上清单写的名字；
   * 没有是 undefined。使用方拿不到提供方包里的契约值，按名字用时就从这里取规则。
   */
  pageRulesOf(name: string): PageContract<object> | undefined {
    for (const entry of this.parts.hosts()?.local()?.plugins ?? []) {
      const provided = entry.page.registrations.services.find(
        (service) => service.name === name && service.side === 'page',
      );
      if (entry.kind === 'system' && provided !== undefined) {
        return { ...provided.contract, side: 'page', title: provided.title };
      }
    }
    return undefined;
  }

  /**
   * 这个插件在页面侧提供一个服务（需求 0265）：只给系统插件；内核的服务只许提供角色契约，而且要担着角色；别的只许是自己清单里
   * `side: page` 的；host 上已经有同名的拒。回撤掉的函数。
   * @throws 不合上面这几条、已经有人提供了、工作台还没起来时
   */
  provideFor<Api extends object>(
    id: PluginId,
    contract: PageContract<Api>,
    implementation: Api,
  ): () => void {
    const { name } = contract;
    if (this.pluginNow(id).kind !== 'system') {
      throw refused(`${name}：页面侧的服务只有系统插件能提供（插件 ${id}）`);
    }
    const kernel = KERNEL_CONTRACTS.get(name);
    if (kernel !== undefined) {
      this.assertRoleContract(id, name, kernel.role);
    } else {
      this.assertOwnPageService(id, name);
    }
    const shell = this.parts.shell();
    if (shell === undefined) {
      throw new RemoteError({ code: 'UNAVAILABLE', message: '工作台还没起来，没有页面侧的服务' });
    }
    return shell.providePlugin(contract, implementation);
  }

  // 角色契约由担着那个角色的系统插件提供（看本机 host 发的版本组）：内核别的服务、别的角色的契约，插件都不能顶
  private assertRoleContract(id: PluginId, name: string, role: UiRole | undefined): void {
    const isMyRole = (this.parts.hosts()?.local()?.uiGroup?.plugins ?? []).some(
      (member) => member.id === id && member.role === role,
    );
    if (role === undefined || !isMyRole) {
      throw refused(`${name} 是内核的服务：插件只能提供自己担的角色的角色契约（插件 ${id}）`);
    }
  }

  // 自己名下、清单里写了 side: page；host 上不许有同名的（门面不知道该往哪一侧发）
  private assertOwnPageService(id: PluginId, name: string): void {
    const isOwnPageService = pluginIdOfService(name) === id && this.pageRulesOf(name) !== undefined;
    if (!isOwnPageService) {
      throw new Error(
        `${name} 不是插件 ${id} 清单里声明的页面侧服务：写进 provides.services，side 写 page`,
      );
    }
    const isOnHost = this.parts.hosts()?.local()?.services[name] !== undefined;
    if (isOnHost) {
      throw new Error(`${name}：本机 host 上已经有同名的服务，页面侧和 host 侧不许同名`);
    }
  }

  private pluginNow(id: PluginId): PagePlugin {
    const plugin = this.parts.pluginOf(id);
    if (plugin === undefined) {
      throw new Error(`插件 ${id} 已经不在了`);
    }
    return plugin;
  }

  private rulesOf(hostId: HostId, name: string): ServiceContractRules | undefined {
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
  ): ServiceContractRules {
    const plugin = this.pluginNow(id);
    const { hostId, name } = target;
    const rules = this.rulesOf(hostId, name);
    if (rules === undefined) {
      throw this.missingService(hostId, name);
    }
    if (!isCallerAllowed(rules, member, plugin.kind)) {
      throw refused(`${name}.${member.name} 不给 ${plugin.kind} 插件用（插件 ${id}）`);
    }
    if (member.kind === 'method') {
      requireGestureIfAsked(
        `${name}.${member.name}`,
        rules.methods[member.name],
        this.parts.isUserGesture,
      );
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
    ): ServiceContractRules => this.checkedRules(id, { hostId, name }, member);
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

  // 页面侧的服务传契约（需求 0264），门面就是它的接口；host 上的服务按名字在运行时找，契约的类型只有调用方知道：签名照 0238
  // 冻结的 `use<Contract>(name)`，实现回通用的门面
  use<Api extends object>(contract: PageContract<Api>): PageFacade<Api>;
  use<Contract extends ServiceContract>(name: string): PageServiceFacade<Contract>;
  use<Api extends object>(name: string): PageFacade<Api>;
  use(
    target: string | PageContract<object>,
  ): PageServiceFacade<ServiceContract> | PageFacade<object> {
    if (typeof target !== 'string') {
      return this.boundPageFacade(target);
    }
    const name = target;
    // 系统插件在页面侧提供的（需求 0265）：规则从提供方的清单读，使用方只 import type 接口
    const pageRules = this.broker.pageRulesOf(name);
    if (pageRules !== undefined) {
      return this.boundPageFacade(pageRules);
    }
    const facade = this.broker.facadeFor(this.pluginId, name);
    const byName =
      this.bound.get(this.ctx.fiber) ?? new Map<string, PageServiceFacade<ServiceContract>>();
    this.bound.set(this.ctx.fiber, byName);
    const bound = byName.get(name) ?? boundToFiber(this.ctx, facade);
    byName.set(name, bound);
    return bound;
  }

  provide<Api extends object>(contract: PageContract<Api>, implementation: Api): () => void {
    // 记在调用方的 fiber 上：插件停了（含起到一半作废）跟着撤
    return effectOnFiber(
      this.ctx,
      () => this.broker.provideFor(this.pluginId, contract, implementation),
      namesOf('provide'),
    );
  }

  // 页面侧门面上记在调用方 fiber 上的：onStatus 一定是订阅；另外是 FIBER_BOUND 表里那几个（需求 0269）。接口里别的订阅由
  // 提供方各自管
  private boundPageFacade(contract: PageContract<object>): PageFacade<object> {
    const facade = this.broker.pageFacadeFor(this.pluginId, contract);
    return {
      ...facade,
      onStatus: (listener: (status: ServiceStatus) => void) =>
        effectOnFiber(this.ctx, () => facade.onStatus(listener), namesOf('onStatus')),
      ...FIBER_BOUND.get(contract.name)?.(this.ctx, facade),
    };
  }
}

function namesOf(method: string): EffectNames {
  return { label: `services.${method}`, logName: 'services' };
}

/** 组件宿主门面里挂内容的那一个方法。 */
interface ComponentMounting {
  mount(input: ComponentMountInput): MountedComponent;
}

/** 命令登记表门面里登记命令的那一个方法。 */
interface CommandRegistering {
  registerCommands(
    commands: readonly ShellCommand[],
    options?: { readonly isCoverable?: boolean },
  ): () => void;
}

/** 软件更新门面里订状态的那一个方法。 */
interface UpdateSubscribing {
  subscribe(listener: () => void): () => void;
}

// 下面四个按契约名认门面：规则保证了门面上这几个方法一定在
function isComponentsFacade(facade: object): facade is ComponentMounting {
  return 'mount' in facade;
}

function isCommandsFacade(facade: object): facade is CommandRegistering {
  return 'registerCommands' in facade;
}

function isConfigFacade(facade: object): facade is ConfigStore {
  return 'watch' in facade && 'forHost' in facade;
}

function isAppUpdateFacade(facade: object): facade is UpdateSubscribing {
  return 'subscribe' in facade && 'canInstall' in facade;
}

/** 门面上要换成「记在调用方 fiber 上」的那几个方法：交回换好的，铺在门面上。 */
type FiberBinder = (ctx: Context, facade: object) => object;

/**
 * 页面侧门面里「调了就一直挂着、要跟着调用方撤」的方法（需求 0269）：回撤掉的函数或带 `release` 的句柄，插件多在 `apply` 里调，
 * 没有 React 的清理替它撤。中介把它们记在调用方的 fiber 上，插件停了、崩了跟着撤，插件不用自己记得；调用方自己先撤了，fiber 上
 * 那一笔跟着去掉。内核自己用的门面（`kernelFacade`）不经这里。
 *
 * 规矩：页面侧契约以后新加这类方法，都要进这张表。只在视图的 effect 里订、卸载时清理掉的订阅（`subscribe` 这一类）不用进。
 */
const FIBER_BOUND: ReadonlyMap<string, FiberBinder> = new Map<string, FiberBinder>([
  [
    shellComponentsRules.name,
    (ctx, facade) =>
      isComponentsFacade(facade)
        ? { mount: (input: ComponentMountInput) => mountOnFiber(ctx, facade, input) }
        : {},
  ],
  [
    shellShortcutsRules.name,
    (ctx, facade) =>
      isCommandsFacade(facade)
        ? {
            registerCommands: (...args: Parameters<CommandRegistering['registerCommands']>) =>
              effectOnFiber(
                ctx,
                () => facade.registerCommands(...args),
                namesOf('registerCommands'),
              ),
          }
        : {},
  ],
  [
    shellClientConfigRules.name,
    (ctx, facade) => (isConfigFacade(facade) ? configOnFiber(ctx, facade) : {}),
  ],
  // 软件更新的订阅（需求 0291）：侧边栏齿轮上的小点、设置左栏「关于」的点按状态记提醒，不一定只在视图里订，插件停了跟着撤
  [
    shellClientAppUpdateRules.name,
    (ctx, facade) =>
      isAppUpdateFacade(facade)
        ? {
            subscribe: (listener: () => void) =>
              effectOnFiber(ctx, () => facade.subscribe(listener), namesOf('subscribe')),
          }
        : {},
  ],
]);

/**
 * 挂一份内容，记在调用方的 fiber 上（需求 0269）：fiber 停了按「关掉」撤；挂的一方自己先撤了，照它给的撤法撤，fiber 上那一笔跟着
 * 去掉。
 */
function mountOnFiber(
  ctx: Context,
  components: ComponentMounting,
  input: ComponentMountInput,
): MountedComponent {
  let mounted: MountedComponent | undefined;
  let how: ComponentRelease = 'closed';
  const release = effectOnFiber(
    ctx,
    () => {
      const handle = components.mount(input);
      mounted = handle;
      return () => handle.release(how);
    },
    namesOf('mount'),
  );
  return {
    setActive: (isActive) => mounted?.setActive(isActive),
    release: (releaseHow) => {
      how = releaseHow;
      release();
    },
  };
}

// 配置的 watch 记在调用方的 fiber 上；forHost 回的那一份也一样
function configOnFiber(ctx: Context, config: ConfigStore): Pick<ConfigStore, 'watch' | 'forHost'> {
  return {
    watch: watchOnFiber(ctx, config),
    forHost: (hostId) => {
      const store = config.forHost(hostId);
      return {
        get: store.get.bind(store),
        problems: store.problems.bind(store),
        update: store.update.bind(store),
        watch: watchOnFiber(ctx, store),
      };
    },
  };
}

function watchOnFiber<Scope extends ConfigScope>(
  ctx: Context,
  store: ScopedConfigStore<Scope>,
): ScopedConfigStore<Scope>['watch'] {
  return (config, listener) =>
    effectOnFiber(ctx, () => store.watch(config, listener), namesOf('watch'));
}
